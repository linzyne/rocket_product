
import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { Product, ArchivedProduct } from './types';
import ProductRow from './components/ProductRow';
import ProductGroupSummary from './components/ProductGroupSummary';
import ProductListPage from './components/ProductListPage';
import StockHistoryPage from './components/StockHistoryPage';
import ReceiveHistoryPage from './components/ReceiveHistoryPage';
import CollectHubPage from './components/CollectHubPage';
import HanjungOrderPage from './components/hanjung/HanjungOrderPage';
import LedgerPage from './components/ledger/LedgerPage';
import TaxPage from './components/ledger/TaxPage';
import OfficeStockPage from './components/OfficeStockPage';
import { useReturnAlertCount } from './components/coupangSend/useReturnAlertCount';
import { useWmsTickets, WMS_TICKET_PAGE } from './components/coupangOrder/data/useWmsTickets';
import WarehouseInPage from './components/hanjung/WarehouseInPage';
import CoupangOrderPage from './components/coupangOrder/CoupangOrderPage';
import CoupangShipPage from './components/coupangShip/CoupangShipPage';
import CoupangSendPage from './components/coupangSend/CoupangSendPage';
import OrderGuardBanner from './components/coupangOrder/OrderGuardBanner';
import CoupangFlowPage from './components/coupangFlow/CoupangFlowPage';
import OrderSearchPage from './components/coupangOrder/OrderSearchPage';
import { installOrderNoCopy } from './utils/copyOrderNo';
import { PlusIcon, DownloadIcon, CloseIcon, BroomIcon, SearchIcon, DocumentAddIcon, SaveIcon, CameraIcon, SettingsIcon, TagIcon, CheckIcon, ArchiveIcon } from './components/Icons';
import ProductLabel from './components/ProductLabel';
import BarcodeLabel from './components/BarcodeLabel';
import BarcodeGalleryPage from './components/BarcodeGalleryPage';
import MarginCalculatorModal from './components/MarginCalculatorModal';
import QuoteGeneratorModal from './components/QuoteGeneratorModal';
import QuoteSettingsModal from './components/QuoteSettingsModal';
import QuoteTemplateManagerModal from './components/QuoteTemplateManagerModal';
import MemoModal from './components/MemoModal';
import ImageRenamer from './components/ImageRenamer';
import ImageEditorModal from './components/ImageEditorModal';
import DetailPageBuilderModal from './components/DetailPageBuilderModal';
import DetailCategoryTabs, { DetailCategory, DetailPage, KIMCHI_CATEGORY_ID, draftIdForCategory, draftIdForPage, getCategoryPages, getActivePage, loadDetailCategories, saveDetailCategories, loadActiveCategoryId, saveActiveCategoryId } from './components/DetailCategoryTabs';
import { defaultCommonDesign, commonPageKey, moveCommonPageText, copyCommonPageText } from './components/DetailCommonInfo';
import { deleteDetailPageDraft, loadDetailPageDraft, saveDetailPageDraft, listDetailPageDrafts } from './data/detailPageDrafts';
import AppSidebar, { AppMenuId, isAppMenuId, MenuPlaceholder } from './components/AppSidebar';
import MissingFieldsModal from './components/MissingFieldsModal';
import { saveDataUrlInProductFolder, productFolderName, productNameFolderName, buildZipBlob, saveFilesInProductFolder, getRootDirectory, isDirectoryPickerSupported, detailSliceFileNames } from './utils/fileSave';
import { loadCopySettings, pushCopySettingsToExtension } from './utils/detailPageCopyPrompt';
import { sendProposalToSupplierHub, requestPendingCategoryQuote, dataUrlToFile, unwrapDownloadedQuote } from './utils/rocketProposal';
import CategoryQuoteFinderModal from './components/CategoryQuoteFinderModal';
import CategoryPickModal from './components/CategoryPickModal';
import { collectMissingFields } from './utils/productValidation';
import {
  QuoteFixedValues,
  DEFAULT_QUOTE_FIXED_VALUES,
  QuoteTemplateRegistration,
  getQuoteTemplates,
  fillQuoteWorkbook,
  parseQuoteWorkbookToProduct,
  dataUrlToArrayBuffer,
  findMissingRequiredCells,
  ensureRequiredCustomFields,
  getAutoCustomFieldValue,
  computeMissingRequiredLabels,
  normalizeHeader,
  getProductMaterialValue,
  RequiredFieldGap,
  OPTION_FIELD_COLOR,
  readCategoryDropdownOptions,
} from './data/quoteTemplates';
import { getAllQuoteTemplates, putQuoteTemplate, deleteQuoteTemplate } from './data/quoteTemplateStore';
import { generateProductImportFields } from './utils/geminiProductImport';
import { generateId } from './utils/id';
import { generateBarcodeNumber } from './utils/barcode';
import { resizeImageDataUrl } from './utils/imageResize';
import { withCoLtdSuffix } from './utils/manufacturerFormat';
import { db, isFirebaseConfigured, ensureSignedIn, onSnapshot } from './utils/firebase';
import { collection, doc, setDoc, deleteDoc, query, where } from 'firebase/firestore';
import { stripClonedScripts, withTimeout, withInlineImageMetrics } from './utils/html2canvasHelpers';
import { useShipDeadline, notifyShipDeadline } from './components/coupangOrder/data/useShipDeadline';
import ProductKeywordPage, { useUnkeyedCount } from './components/ProductKeywordPage';

// This tells TypeScript that the global variables from CDNs exist.
declare var XLSX: any;
declare var html2canvas: any;
declare var ExcelJS: any;

// 옵션(색상 등) 순번에 맞춰 "001s.png"(대표) / "001.png"(상세) / "001L.png"(라벨) 형태의 기본
// 파일명을 만든다. 옵션 그룹 안에서 이 순번이 항상 1,2,3...으로 이어지도록 호출하는 쪽에서
// 맞춰준다(handleImportFrom1688, handleDuplicateProduct 등 옵션을 새로 만드는 지점 참고).
const numberedFileNames = (orderNumber?: number): Pick<Product, 'thumbnailFile' | 'detailFile' | 'labelFile'> => {
  const numStr = orderNumber && orderNumber > 0 ? String(orderNumber).padStart(3, '0') : '';
  return {
    thumbnailFile: numStr ? `${numStr}s.png` : '',
    detailFile: numStr ? `${numStr}.png` : '',
    labelFile: numStr ? `${numStr}L.png` : '',
  };
};

const createNewProduct = (orderNumber?: number): Product => {
  return {
    id: generateId(),
    url: '',
    memo: '',
    category: '',
    quoteTemplateId: '',
    productName: '',
    sku: '',
    barcode: generateBarcodeNumber(),
    costPrice: '',
    supplyPrice: '',
    sellingPrice: '',
    margin: '',
    color: '',
    quantity: '1',
    searchKeyword: '',
    sizeWidth: '',
    sizeHeight: '',
    sizeDepth: '',
    packageSize: '',
    packageSizeSameAsProduct: true,
    weight: '',
    manufacturer: '주노엘협력사',
    material: '',
    countryOfOrigin: 'Made in China',
    importer: '주노엘',
    recommendedAge: '만14세이상',
    asContact: '주노엘 01072971135',
    cautionNote: '화기주의',
    ...numberedFileNames(orderNumber),
    thumbnailDataUrl: '',
    detailDataUrl: '',
    labelDataUrl: '',
    customFields: {},
  };
};

// 옵션(색상 등)이 다른 여러 상품행을 같은 상품 그룹으로 묶기 위한 키. URL이 있으면 그 URL을
// 공유하는 행들을 한 그룹으로 보고, URL이 없는(아직 채워지지 않은) 행은 각자 자기 자신만의
// 그룹으로 취급한다.
const getProductGroupKey = (product: Pick<Product, 'id' | 'url'>): string => {
  const url = product.url.trim();
  return url ? `url:${url}` : `id:${product.id}`;
};

// 상세페이지와 라벨(제품필수표시사항) 이미지는 모두 옵션 그룹 전체가 공유하는 한 장이므로,
// 견적서에는 옵션마다 다른 자기 자신의 detailFile/labelFile이 아니라 그룹 첫 번째 옵션의
// 파일명을 모든 행에 동일하게 채운다.
const withSharedGroupFiles = (groupProducts: Product[]): Product[] => {
  const sharedDetailFile = groupProducts[0]?.detailFile ?? '';
  const sharedLabelFile = groupProducts[0]?.labelFile ?? '';
  return groupProducts.map(p => (
    p.detailFile === sharedDetailFile && p.labelFile === sharedLabelFile
      ? p
      : { ...p, detailFile: sharedDetailFile, labelFile: sharedLabelFile }
  ));
};

// 예전 버전에서 파일명 없이 만들어진 행(확장의 "상페 에디터" 버튼으로 생긴 행 등)은 대표/상세/
// 라벨 파일명이 비어 있어 견적서 등록 때 "입력하지 않은 항목"으로 걸린다. 불러올 때 옵션 그룹 안의
// 순서(1번=001, 2번=002...)대로 비어 있는 파일명만 채워 준다(이미 있는 이름은 그대로 둔다).
const withDefaultFileNames = (products: Product[]): Product[] => {
  const seqByGroup = new Map<string, number>();
  return products.map(product => {
    const key = getProductGroupKey(product);
    const seq = (seqByGroup.get(key) ?? 0) + 1;
    seqByGroup.set(key, seq);
    const defaults = numberedFileNames(seq);
    const filled: Product = {
      ...product,
      thumbnailFile: product.thumbnailFile || defaults.thumbnailFile,
      detailFile: product.detailFile || defaults.detailFile,
      labelFile: product.labelFile || defaults.labelFile,
    };
    return filled;
  });
};

const getInitialProducts = (): Product[] => {
  try {
    const savedProductsJSON = localStorage.getItem('products');
    if (savedProductsJSON) {
      let savedProducts = JSON.parse(savedProductsJSON);
      
      if (Array.isArray(savedProducts)) {
        savedProducts = savedProducts.filter(p => p && typeof p === 'object');
      } else {
        savedProducts = [];
      }

      if (savedProducts.length > 0) {
        const seenIds = new Set<string>();
        
        return withDefaultFileNames(savedProducts.map((p: Partial<Product>) => {
          const hydratedProduct = { ...createNewProduct(), ...p };

          if (!hydratedProduct.id || seenIds.has(hydratedProduct.id)) {
            hydratedProduct.id = generateId();
          }
          seenIds.add(hydratedProduct.id);

          // macOS 환경 등에서 예전에 자모 분리(NFD) 상태로 저장된 한글이 남아있으면(화면엔 정상으로
          // 보이지만 엑셀 등에서는 깨져 보임) 불러오는 시점에 조합형(NFC)으로 정리한다.
          (Object.keys(hydratedProduct) as (keyof Product)[]).forEach(key => {
            const v = hydratedProduct[key];
            if (typeof v === 'string') (hydratedProduct as any)[key] = v.normalize('NFC');
          });

          // A/S 번호가 바뀌었다(12/15). 예전 번호로 저장된 상품도 새 번호로 맞춘다.
          if (typeof hydratedProduct.asContact === 'string') {
            hydratedProduct.asContact = hydratedProduct.asContact.replace(/010-?4862-?9452/g, '01072971135');
          }

          return hydratedProduct;
        }));
      }
    }
  } catch (error) {
    console.error("Failed to load products from localStorage", error);
  }
  
  return [createNewProduct(1)];
};

const getInitialQuoteFixedValues = (): QuoteFixedValues => {
  try {
    const savedJSON = localStorage.getItem('quoteFixedValues');
    if (savedJSON) {
      return { ...DEFAULT_QUOTE_FIXED_VALUES, ...JSON.parse(savedJSON) };
    }
  } catch (error) {
    console.error("Failed to load quote fixed values from localStorage", error);
  }

  return DEFAULT_QUOTE_FIXED_VALUES;
};

// 견적서 파일은 IndexedDB에 저장하지만, 구버전(localStorage 기반)에서 등록했던
// 데이터가 남아있을 수 있으므로 앱 시작 시 1회 마이그레이션에 사용합니다.
const getLegacyQuoteTemplateRegistrations = (): QuoteTemplateRegistration[] => {
  try {
    const savedJSON = localStorage.getItem('quoteTemplateRegistrations');
    if (savedJSON) {
      const parsed = JSON.parse(savedJSON);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (error) {
    console.error("Failed to load legacy quote template registrations from localStorage", error);
  }

  return [];
};

// 카테고리는 견적서 등록과 별개로 독립적으로 저장됩니다.
// 사용자가 명시적으로 삭제하기 전까지는(견적서를 삭제하더라도) 절대 사라지지 않습니다.
const getInitialCategories = (): string[] => {
  try {
    const savedJSON = localStorage.getItem('categories');
    if (savedJSON) {
      const parsed = JSON.parse(savedJSON);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (error) {
    console.error("Failed to load categories from localStorage", error);
  }

  return [];
};

// 상품목록(등록 이력)은 이미지/엑셀 파일 없이 url·상품명·가격·바코드만 담는 가벼운 스냅샷이라
// products와 별개의 localStorage 키에 저장해서, 상품 목록을 삭제/초기화해도 남아있게 한다.
// 사용자가 직접 삭제 버튼을 누르기 전엔 절대 사라지면 안 되는 데이터라, 쓸 때마다 별도의 백업
// 키에도 함께 저장해두고 원본 키가 어떤 이유로든 깨져 있으면 백업에서 복구한다.
const ARCHIVE_STORAGE_KEY = 'productArchive';
const ARCHIVE_BACKUP_STORAGE_KEY = 'productArchive_backup';
// Firebase가 설정돼 있으면(utils/firebase.ts) 이 Firestore 컬렉션이 진짜 저장소가 되고, 여러
// 컴퓨터가 이 컬렉션 하나를 실시간으로 공유해서 본다. localStorage는 그 위에 얹는 로컬 캐시일 뿐이다.
const ARCHIVE_COLLECTION = 'rocketProposalArchive';
// 카테고리와 견적서 등록 내역도 상품목록과 같은 방식으로 Firestore 컬렉션을 진짜 저장소로 삼아
// 여러 컴퓨터가 공유한다. 카테고리는 이름 자체를 문서 id로 써서 자연스럽게 중복을 막는다.
const CATEGORY_COLLECTION = 'rocketProposalCategories';
const QUOTE_TEMPLATE_COLLECTION = 'rocketProposalQuoteTemplates';

const putQuoteTemplateRemote = async (registration: QuoteTemplateRegistration): Promise<void> => {
  if (!isFirebaseConfigured || !db) return;
  const firestore = db;
  await ensureSignedIn();
  await setDoc(doc(firestore, QUOTE_TEMPLATE_COLLECTION, registration.id), registration);
};

const deleteQuoteTemplateRemote = async (id: string): Promise<void> => {
  if (!isFirebaseConfigured || !db) return;
  const firestore = db;
  await ensureSignedIn();
  await deleteDoc(doc(firestore, QUOTE_TEMPLATE_COLLECTION, id));
};

const parseArchiveJSON = (json: string | null): ArchivedProduct[] | null => {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const getInitialArchivedProducts = (): ArchivedProduct[] => {
  const primary = parseArchiveJSON(localStorage.getItem(ARCHIVE_STORAGE_KEY));
  if (primary) return primary;

  const backup = parseArchiveJSON(localStorage.getItem(ARCHIVE_BACKUP_STORAGE_KEY));
  if (backup) {
    console.warn('상품목록(productArchive)이 손상되어 백업에서 복구했습니다.');
    return backup;
  }

  return [];
};

// 상품목록이 많아질수록 Firestore 읽기 비용과 초기 로딩이 느려지므로, 앱을 열 때 전체를 다
// 불러오지 않고 최근 며칠치만 불러온다. 이 기본 기간은 사용자가 상품목록 화면에서 직접 바꿀 수
// 있고, 한 번 바꾸면 다음에 앱을 열 때도 그 값을 그대로 사용한다(localStorage에 저장).
const ARCHIVE_LOOKBACK_DAYS_KEY = 'productArchiveLookbackDays';
const DEFAULT_ARCHIVE_LOOKBACK_DAYS = 3;

const getInitialArchiveLookbackDays = (): number => {
  const raw = parseInt(localStorage.getItem(ARCHIVE_LOOKBACK_DAYS_KEY) || '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_ARCHIVE_LOOKBACK_DAYS;
};

const toLocalDateOnly = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const dateRangeFromLookbackDays = (days: number): { start: string; end: string } => {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - (days - 1));
  return { start: toLocalDateOnly(start), end: toLocalDateOnly(end) };
};

// 'YYYY-MM-DD'(달력상 로컬 날짜)를 Firestore savedAt(UTC ISO 문자열) 범위 비교에 쓸 수 있게 바꾼다.
const localDateBoundToISO = (dateStr: string, endOfDay: boolean): string => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
  return dt.toISOString();
};

const isBlankProductForArchive = (p: Product): boolean => !p.url.trim() && !p.productName.trim();

// 상품목록에 이미 저장된 항목인지 판단하는 키. 같은 URL이라도 옵션(색상 등)마다 다른 상품이므로
// 바코드로 옵션까지 구분하고, 바코드가 비어 있으면 상품명+색상으로 구분한다.
const archiveMatchKey = (url: string, barcode: string, productName: string, color: string): string => {
  const u = url.trim();
  const bc = barcode.trim();
  if (u && bc) return `url:${u}|bc:${bc}`;
  if (u) return `url:${u}|name:${productName.trim()}|color:${color.trim()}`;
  return `name:${productName.trim()}|color:${color.trim()}`;
};

const buildArchiveEntry = (p: Product, thumbnailDataUrl: string): ArchivedProduct => ({
  id: generateId(),
  savedAt: new Date().toISOString(),
  url: p.url.trim(),
  productName: p.productName.trim(),
  costPrice: p.costPrice,
  supplyPrice: p.supplyPrice,
  sellingPrice: p.sellingPrice,
  margin: String((Number(p.sellingPrice) || 0) - (Number(p.supplyPrice) || 0)),
  barcode: p.barcode,
  color: p.color,
  sizeWidth: p.sizeWidth,
  sizeHeight: p.sizeHeight,
  sizeDepth: p.sizeDepth,
  material: getProductMaterialValue(p),
  countryOfOrigin: p.countryOfOrigin,
  recommendedAge: p.recommendedAge,
  cautionNote: p.cautionNote,
  importer: p.importer,
  manufacturer: p.manufacturer,
  thumbnailDataUrl,
  // 상품 등록 화면에 적어둔 메모를 상품목록으로도 그대로 옮겨서, 목록에서 바로 보고 고칠 수 있게 한다.
  memo: p.memo || '',
  approvalStatus: 'pending',
});


// 1688 확장의 "등록하기"는 이 앱을 ?openDetail=1 로 새 창에 연다. 그 창에서는 상페작업 화면만
// 보여주고(로켓제안서 목록은 그리지 않는다) 메뉴도 접어서 시작한다.
const OPENED_FOR_DETAIL = new URLSearchParams(window.location.search).get('openDetail') === '1';

const SIDEBAR_COLLAPSED_KEY = 'sidebarCollapsed';

const readMenuFromHash = (): AppMenuId => {
  const id = window.location.hash.replace(/^#\/?/, '');
  return isAppMenuId(id) ? id : 'proposal';
};


// 상페·카테고리 삭제는 되돌릴 수 없어서, 잘못 누른 ×로 지워지지 않게 세 번 묻는다.
const confirmThreeTimes = (message: string) =>
  window.confirm(message) &&
  window.confirm('정말 지울까요? (2/3)\n지우면 되돌릴 수 없어요.') &&
  window.confirm('마지막으로 확인합니다. 정말 지울까요? (3/3)');

const App: React.FC = () => {
  const [products, setProducts] = useState<Product[]>(getInitialProducts());
  // 게시판 형태의 상품 그룹 중 펼쳐진(옵션까지 보이는) 그룹을 상품 id로 추적한다. 그룹을 구분하는
  // key(URL 기반)로 직접 추적하면 URL을 타이핑하는 도중 매 글자마다 key가 바뀌어서 펼친 상태가
  // 풀려버리므로, 바뀌지 않는 상품 id를 기준으로 "이 그룹에 속한 상품 중 하나라도 펼쳐짐으로
  // 표시돼 있으면 그 그룹은 펼쳐진 것"으로 판단한다. 기본은 전부 접힌 상태이되, 완전히 빈 새
  // 프로젝트(상품 1개, 아무 값도 없음)일 때만 바로 입력할 수 있게 펼쳐서 시작한다.
  const [expandedProductIds, setExpandedProductIds] = useState<Set<string>>(() => {
    if (products.length === 1 && !products[0].url.trim() && !products[0].productName.trim()) {
      return new Set([products[0].id]);
    }
    return new Set();
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [isLabelModalOpen, setIsLabelModalOpen] = useState(false);
  const [isBarcodeLabelModalOpen, setIsBarcodeLabelModalOpen] = useState(false);
  const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false);
  const [isQuoteSettingsModalOpen, setIsQuoteSettingsModalOpen] = useState(false);
  const [isQuoteTemplateManagerOpen, setIsQuoteTemplateManagerOpen] = useState(false);
  const [quoteFixedValues, setQuoteFixedValues] = useState<QuoteFixedValues>(getInitialQuoteFixedValues());
  const [quoteTemplateRegistrations, setQuoteTemplateRegistrations] = useState<QuoteTemplateRegistration[]>([]);
  const [categories, setCategories] = useState<string[]>(getInitialCategories());
  const [generatingProductQuoteId, setGeneratingProductQuoteId] = useState<string | null>(null);
  const [integratedDownloadingId, setIntegratedDownloadingId] = useState<string | null>(null);
  const [integratedDownloadDoneId, setIntegratedDownloadDoneId] = useState<string | null>(null);
  // 통합다운 완료 후 "상품목록에 저장할까요?" 확인을 눌러 저장했을 때, 별표를 잠깐 활성화 표시하기 위한 id.
  const [integratedDownloadArchiveDoneId, setIntegratedDownloadArchiveDoneId] = useState<string | null>(null);
  // 카테고리 견적서 찾기 모달을 연 상품 id. 받아온 견적서를 이 상품에 바로 연결한다.
  const [categoryFinderProductId, setCategoryFinderProductId] = useState<string | null>(null);
  // 아래에서 정의되는 applyImportPayload를, 그보다 위에 있는 effect에서 쓰기 위한 통로.
  const applyImportPayloadRef = useRef<((productId: string, payload: any) => Promise<void>) | null>(null);
  // 확장이 상세페이지 에디터를 열면서 보내준 값. 새로 만든 행이 목록에 들어온 뒤에 채운다.
  const [pendingDetailImport, setPendingDetailImport] = useState<{ productId: string; payload: any } | null>(null);
  // 1688 창에서 받아둔 견적서에 카테고리가 여러 개 들어 있을 때, 어느 값을 쓸지 물어보는 창.
  // 고를 때까지 기다려야 해서 resolve를 들고 있는다.
  const [categoryPick, setCategoryPick] = useState<{ options: string[]; resolve: (value: string | null) => void } | null>(null);
  // 확장이 1688 페이지에서 받아 보내준 사진(dataURL). 상품에 저장하지 않고 에디터에만 한 번
  // 넘긴다 — 상품 목록은 localStorage에 들어가므로 사진을 실으면 금세 용량이 찬다.
  const [importedDetailPhotos, setImportedDetailPhotos] = useState<string[] | null>(null);

  // 견적서 선택/관리 화면에 보여줄 목록. 카테고리 견적서 찾기로 받아온 임시 양식(hidden)은
  // 그 상품에서만 쓰이므로 목록에는 넣지 않는다.
  const visibleQuoteTemplateRegistrations = useMemo(
    () => quoteTemplateRegistrations.filter(r => !r.hidden),
    [quoteTemplateRegistrations],
  );
  // 상세페이지 빌더에서 "상세 이미지로 저장"을 누른 직후 잠깐 체크 아이콘으로 바꿔서, 목록을 훑어볼 때
  // 이 상품은 상세페이지 작업이 끝났다는 걸 알 수 있게 한다(통합다운로드 완료 표시와 같은 패턴).
  const [detailPageDoneId, setDetailPageDoneId] = useState<string | null>(null);
  const [extensionsLinkCopied, setExtensionsLinkCopied] = useState(false);
  const [missingFieldsProductId, setMissingFieldsProductId] = useState<string | null>(null);
  const [requiredFieldGaps, setRequiredFieldGaps] = useState<RequiredFieldGap[] | null>(null);
  const [importingProductQuoteId, setImportingProductQuoteId] = useState<string | null>(null);
  const [importing1688ProductIds, setImporting1688ProductIds] = useState<Set<string>>(new Set());
  // 1688 붙여넣기 시 AI(Gemini)로 상품명/제조사/색상을 번역할지 여부. 끄면 원문 그대로 채워서
  // API 비용이 들지 않는다. 상품행마다 따로 두지 않고 앱 전체에서 공유하는 설정이라 localStorage에 저장한다.
  const [use1688AiTranslation, setUse1688AiTranslation] = useState<boolean>(() => localStorage.getItem('use1688AiTranslation') !== '0');
  const [currentProductForLabel, setCurrentProductForLabel] = useState<Product | null>(null);
  const [generatedLabelImage, setGeneratedLabelImage] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [currentProductForBarcodeLabel, setCurrentProductForBarcodeLabel] = useState<Product | null>(null);
  const [generatedBarcodeLabelImage, setGeneratedBarcodeLabelImage] = useState<string | null>(null);
  const [isGeneratingBarcodeLabel, setIsGeneratingBarcodeLabel] = useState(false);
  // Off-screen 라벨 렌더링/캡처용 (통합다운): 모달을 열지 않고도 같은 ProductLabel 마크업으로 이미지를 만든다.
  const [labelCaptureProduct, setLabelCaptureProduct] = useState<Product | null>(null);
  const labelCaptureResolveRef = useRef<((dataUrl: string | null) => void) | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isSampleExporting, setIsSampleExporting] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [currentView, setCurrentView] = useState<'products' | 'renamer' | 'productList'>('products');
  const [activeMenu, setActiveMenu] = useState<AppMenuId>(() => (OPENED_FOR_DETAIL ? 'detail' : readMenuFromHash()));
  // 발송대기 마감(입고예정일 하루 전)이 다가왔는데 아직 발송대기에 없는 발주. 어느 화면에 있든 메뉴 숫자와 컴퓨터 알림으로 알린다.
  const shipDeadline = useShipDeadline();
  useEffect(() => { notifyShipDeadline(shipDeadline); }, [shipDeadline]);
  // 키워드를 안 정한 상품 수(새 상품이 생기면 메뉴 옆 숫자로 알려 준다).
  const unkeyed = useUnkeyedCount();
  // 발송완료 중 입고 안 된 줄(✕) 수. 메뉴 발송완료에 배지로.
  const returnAlerts = useReturnAlertCount();
  // 서허 요청 관리에 요청자 WMS 새 요청 수. 메뉴 요청목록에 배지로, 누르면 서허를 새 탭으로 연다.
  const wmsTickets = useWmsTickets();
  const selectMenu = (id: AppMenuId) => {
    if (id === 'ticket-requests') { window.open(WMS_TICKET_PAGE + wmsTickets.filter, '_blank'); return; }
    setActiveMenu(id);
  };
  // 카톡 연결(서버 /api/kakao/callback)에서 돌아왔을 때 결과를 알려 주고 주소에서 지운다.
  useEffect(() => {
    const kakao = new URLSearchParams(window.location.search).get('kakao');
    if (!kakao) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    alert(kakao === 'ok' ? '카톡 알림이 연결됐어요. 카톡에 확인 메시지가 갔을 거예요.' : `카톡 연결에 실패했어요: ${kakao}`);
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (OPENED_FOR_DETAIL) return true;
    try { return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'; } catch { return false; }
  });
  // 확장이 연 창은 값이 도착해 상품 행이 만들어질 때까지 잠깐 기다린다. 그 사이에 상페작업 메뉴가
  // 비어 있다고 독립 상세페이지를 먼저 열어버리지 않게 막는 표시.
  const [awaitingUrlDetail, setAwaitingUrlDetail] = useState(OPENED_FOR_DETAIL);
  // 상페작업 안의 카테고리 탭(김치, ...).
  const [detailCategories, setDetailCategories] = useState<DetailCategory[]>(loadDetailCategories);
  const [activeDetailCategoryId, setActiveDetailCategoryId] = useState(() => loadActiveCategoryId(loadDetailCategories()));
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const resetAllTimeoutRef = useRef<number | null>(null);
  const [activeProductId, setActiveProductId] = useState<string | null>(null);
  const [archivedProducts, setArchivedProducts] = useState<ArchivedProduct[]>(getInitialArchivedProducts());
  // 상품목록(클라우드 모드)을 몇 일치까지 불러올지. 상품목록 화면에서 사용자가 바꾸면 즉시 이
  // 범위로 다시 불러오고, 다음 실행 때 기본값으로도 저장된다.
  const [archiveLookbackDays, setArchiveLookbackDays] = useState<number>(getInitialArchiveLookbackDays());
  const [archiveDateRange, setArchiveDateRange] = useState<{ start: string; end: string }>(() =>
    dateRangeFromLookbackDays(getInitialArchiveLookbackDays())
  );

  const [marginCalculatorState, setMarginCalculatorState] = useState<{isOpen: boolean; productId: string | null}>({
    isOpen: false,
    productId: null,
  });
  const [memoModalState, setMemoModalState] = useState<{
    isOpen: boolean;
    product: Product | null;
  }>({ isOpen: false, product: null });
  
  // Image Editor Modal State
  const [imageEditorState, setImageEditorState] = useState<{
    isOpen: boolean;
    product: Product | null;
  }>({ isOpen: false, product: null });

  // Detail Page Builder Modal State
  const [detailPageBuilderState, setDetailPageBuilderState] = useState<{
    isOpen: boolean;
    product: Product | null;
    // 헤더의 "상페작업" 버튼으로 연 경우 — 상품 목록에 없는 임시 상품이라 저장 결과를 되돌려
    // 넣을 행이 없다. 그래서 저장은 목록 반영 대신 파일로 바로 내려받는 것으로 끝낸다.
    standalone: boolean;
    // 상품목록(등록 이력)에서 "상페 수정"으로 연 경우. 로켓제안서 행이 없으니 저장은 파일 내려받기로
    // 끝내고(standalone과 같다), 닫으면 상품목록으로 돌아간다. 글은 URL로 클라우드에서 불러온다.
    fromArchive?: boolean;
  }>({ isOpen: false, product: null, standalone: false });

  const labelRef = useRef<HTMLDivElement>(null);
  const barcodeLabelRef = useRef<HTMLDivElement>(null);
  const hiddenLabelCaptureRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (resetAllTimeoutRef.current) {
        clearTimeout(resetAllTimeoutRef.current);
      }
    };
  }, []);

  // 앱 시작 시 IndexedDB에서 등록된 견적서를 불러옵니다. 구버전에서 localStorage에
  // 저장했던 견적서가 남아있다면 IndexedDB로 옮겨서 계속 사용할 수 있게 합니다.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        let loaded = await getAllQuoteTemplates();

        const legacyRegistrations = getLegacyQuoteTemplateRegistrations();
        if (legacyRegistrations.length > 0) {
          const existingIds = new Set(loaded.map(r => r.id));
          const toMigrate = legacyRegistrations.filter(r => r && r.id && !existingIds.has(r.id));
          for (const registration of toMigrate) {
            await putQuoteTemplate(registration);
          }
          if (toMigrate.length > 0) {
            loaded = await getAllQuoteTemplates();
          }
          localStorage.removeItem('quoteTemplateRegistrations');
        }

        if (cancelled) return;
        setQuoteTemplateRegistrations(loaded);

        // 카테고리 레지스트리가 비어있다면(구버전 사용자) 불러온 견적서들의 카테고리를 승계합니다.
        if (!localStorage.getItem('categories')) {
          const migratedCategories = Array.from(new Set(loaded.map(r => r.category).filter(Boolean)));
          if (migratedCategories.length > 0) {
            setCategories(migratedCategories);
            try {
              localStorage.setItem('categories', JSON.stringify(migratedCategories));
            } catch (error) {
              console.error("Failed to save migrated categories to localStorage", error);
            }
          }
        }
      } catch (error) {
        console.error("Failed to load quote templates from IndexedDB", error);
        alert('등록된 견적서를 불러오는 데 실패했습니다. 브라우저가 IndexedDB를 지원하는지 확인해주세요.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveProducts = useCallback(() => {
    setSaveStatus('saving');
    try {
      localStorage.setItem('products', JSON.stringify(products));
      setTimeout(() => { // Give feedback to the user
          setSaveStatus('saved');
          setTimeout(() => setSaveStatus('idle'), 1500);
      }, 500);
    } catch (error) {
      console.error("Failed to save products to localStorage", error);
      alert('저장에 실패했습니다.');
      setSaveStatus('idle');
    }
  }, [products]);

  // 상품목록은 용량이 작아(썸네일도 리사이즈해서 저장) 바뀔 때마다 바로 저장해도 부담이 없다. 다만 최초
  // 마운트 시 이 effect가 한 번 더 도는 것까지 그대로 저장해버리면, 어떤 이유로든(다른 곳에서
  // 손상시킨 값 등) 불러오기가 실패해 빈 배열로 시작한 경우 그 순간 원본 데이터를 덮어써서
  // 영구히 잃어버릴 수 있다. 그래서 마운트 직후 첫 실행은 건너뛰고, 실제로 상품을 저장/삭제해서
  // 값이 바뀔 때만 기록한다.
  const isFirstArchivePersistRef = useRef(true);
  useEffect(() => {
    if (isFirstArchivePersistRef.current) {
      isFirstArchivePersistRef.current = false;
      return;
    }
    try {
      const json = JSON.stringify(archivedProducts);
      localStorage.setItem(ARCHIVE_STORAGE_KEY, json);
      localStorage.setItem(ARCHIVE_BACKUP_STORAGE_KEY, json);
    } catch (error) {
      console.error("Failed to save product archive to localStorage", error);
    }
  }, [archivedProducts]);

  // 카테고리 상태가 바뀔 때마다(로컬 등록이든, 클라우드에서 받아온 것이든) localStorage에도
  // 그대로 반영해 둔다. Firebase가 꺼져 있거나 오프라인일 때도 이 캐시로 계속 동작한다.
  const isFirstCategoriesPersistRef = useRef(true);
  useEffect(() => {
    if (isFirstCategoriesPersistRef.current) {
      isFirstCategoriesPersistRef.current = false;
      return;
    }
    try {
      localStorage.setItem('categories', JSON.stringify(categories));
    } catch (error) {
      console.error("Failed to save categories to localStorage", error);
    }
  }, [categories]);

  // Firebase가 설정돼 있으면 이 컬렉션을 실시간 구독해서, 다른 컴퓨터에서 저장/삭제한 내용이
  // 이 화면에도 바로 반영되게 한다(두 컴퓨터 동시 작업 동기화). 전체를 다 읽으면 상품목록이
  // 많아질수록 Firestore 읽기 비용과 로딩 속도가 나빠지므로, savedAt 기준으로 선택된 기간만
  // 읽어온다. archiveDateRange가 바뀌면(사용자가 기간을 조정하면) 이 범위로 다시 구독한다.
  useEffect(() => {
    if (!isFirebaseConfigured || !db) return;
    const firestore = db;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    const startISO = localDateBoundToISO(archiveDateRange.start, false);
    const endISO = localDateBoundToISO(archiveDateRange.end, true);
    const archiveQuery = query(
      collection(firestore, ARCHIVE_COLLECTION),
      where('savedAt', '>=', startISO),
      where('savedAt', '<=', endISO)
    );

    (async () => {
      await ensureSignedIn();
      if (cancelled) return;
      unsubscribe = onSnapshot(
        archiveQuery,
        snapshot => {
          const entries = snapshot.docs.map(d => d.data() as ArchivedProduct);
          setArchivedProducts(entries);
        },
        error => {
          console.error('상품목록 실시간 동기화 실패(이 기기에 저장된 내용은 유지됩니다):', error);
        }
      );
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [archiveDateRange]);

  // Firebase가 설정돼 있으면 카테고리도 실시간으로 공유합니다. 이 기기에 이미 등록돼 있던(과거
  // 로컬 전용 시절 등록분 포함) 카테고리는 최초 연결 시 한 번 클라우드로 올려 보내서, 서로 다른
  // 컴퓨터에서 각자 등록해둔 카테고리가 합쳐지고 어느 쪽에서도 사라지지 않게 합니다.
  useEffect(() => {
    if (!isFirebaseConfigured || !db) return;
    const firestore = db;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    let pushedLocalOnly = false;

    (async () => {
      await ensureSignedIn();
      if (cancelled) return;
      unsubscribe = onSnapshot(
        collection(firestore, CATEGORY_COLLECTION),
        snapshot => {
          const cloudNames = snapshot.docs.map(d => (d.data().name as string) || d.id);
          setCategories(prev => Array.from(new Set([...cloudNames, ...prev])));

          if (!pushedLocalOnly) {
            pushedLocalOnly = true;
            const cloudSet = new Set(cloudNames);
            const localOnly = getInitialCategories().filter(name => !cloudSet.has(name));
            if (localOnly.length > 0) {
              Promise.all(
                localOnly.map(name => setDoc(doc(firestore, CATEGORY_COLLECTION, name), { name, createdAt: Date.now() }))
              ).catch(error => console.error('로컬 카테고리를 클라우드로 옮기는 데 실패했습니다:', error));
            }
          }
        },
        error => {
          console.error('카테고리 실시간 동기화 실패(이 기기에 저장된 내용은 유지됩니다):', error);
        }
      );
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // Firebase가 설정돼 있으면 견적서 등록 내역도 실시간으로 공유합니다. IndexedDB에 이미 등록돼
  // 있던(과거 로컬 전용 시절 포함) 견적서는 최초 연결 시 한 번 클라우드로 올려 보냅니다. 클라우드에서
  // 받은 등록 내역은 오프라인 대비용으로 이 기기의 IndexedDB에도 그대로 다시 캐시해 둡니다.
  useEffect(() => {
    if (!isFirebaseConfigured || !db) return;
    const firestore = db;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    let pushedLocalOnly = false;

    (async () => {
      await ensureSignedIn();
      if (cancelled) return;
      unsubscribe = onSnapshot(
        collection(firestore, QUOTE_TEMPLATE_COLLECTION),
        snapshot => {
          const cloudRegistrations = snapshot.docs.map(d => d.data() as QuoteTemplateRegistration);
          setQuoteTemplateRegistrations(cloudRegistrations);
          cloudRegistrations.forEach(r => {
            putQuoteTemplate(r).catch(error => console.error('견적서를 이 기기 캐시에 저장하는 데 실패했습니다:', error));
          });

          if (!pushedLocalOnly) {
            pushedLocalOnly = true;
            (async () => {
              try {
                const localRegistrations = await getAllQuoteTemplates();
                const cloudIds = new Set(cloudRegistrations.map(r => r.id));
                const localOnly = localRegistrations.filter(r => r && r.id && !cloudIds.has(r.id));
                await Promise.all(localOnly.map(r => setDoc(doc(firestore, QUOTE_TEMPLATE_COLLECTION, r.id), r)));
              } catch (error) {
                console.error('로컬 견적서를 클라우드로 옮기는 데 실패했습니다:', error);
              }
            })();
          }
        },
        error => {
          console.error('견적서 실시간 동기화 실패(이 기기에 저장된 내용은 유지됩니다):', error);
        }
      );
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // 클라우드 모드의 상품목록은 "조회 기간"으로 걸러진 Firestore 구독 결과다. 그래서 앱을 켜둔
  // 채 날이 바뀌었거나 기간을 과거로 좁혀둔 상태에서 새로 저장하면, 저장은 됐는데도 목록에
  // 나타나지 않아 저장이 안 된 것처럼 보인다. 저장 직전에 오늘이 기간 안에 들어오게 넓혀둔다.
  const ensureArchiveRangeIncludesToday = useCallback(() => {
    const today = toLocalDateOnly(new Date());
    setArchiveDateRange(prev => {
      const start = prev.start > today ? today : prev.start;
      const end = prev.end < today ? today : prev.end;
      return start === prev.start && end === prev.end ? prev : { start, end };
    });
  }, []);

  const archiveProducts = useCallback((toArchive: Product[]): boolean => {
    const candidates = toArchive.filter(p => !isBlankProductForArchive(p));
    if (candidates.length === 0) return false;

    // 같은 옵션이 이미 상품목록에 저장돼 있으면 매번 새로 쌓이지 않도록, 저장 전에 확인해서
    // 덮어쓸지 건너뛸지 물어본다. 새로 추가되는 항목(중복 아님)은 항상 그대로 저장한다.
    const existingByKey = new Map<string, ArchivedProduct>();
    archivedProducts.forEach(e => existingByKey.set(archiveMatchKey(e.url, e.barcode, e.productName, e.color), e));

    const isDuplicate = (p: Product) => existingByKey.has(archiveMatchKey(p.url, p.barcode, p.productName, p.color));
    const duplicateCount = candidates.filter(isDuplicate).length;

    let overwriteDuplicates = true;
    if (duplicateCount > 0) {
      overwriteDuplicates = window.confirm(
        `이미 상품목록에 저장된 항목이 ${duplicateCount}개 있습니다. 덮어쓸까요?\n(취소하면 이미 저장된 항목은 건너뛰고 새 항목만 저장합니다)`
      );
    }
    const toSave = overwriteDuplicates ? candidates : candidates.filter(p => !isDuplicate(p));
    if (toSave.length === 0) return false;
    ensureArchiveRangeIncludesToday();

    (async () => {
      // 원본 대표 이미지는 크기가 커서(Firestore 문서당 1MB 제한, localStorage 용량) 그대로
      // 저장하지 않고, 목록 미리보기에 필요한 만큼만 작게 리사이즈해서 저장한다.
      const entries = await Promise.all(toSave.map(async p => {
        const thumbnailDataUrl = p.thumbnailDataUrl
          ? await resizeImageDataUrl(p.thumbnailDataUrl).catch(() => '')
          : '';
        const built = buildArchiveEntry(p, thumbnailDataUrl);
        // 기존 항목을 덮어쓰는 경우 같은 id를 재사용해서(새 문서를 만드는 대신) 원래 있던
        // 자리에서 그대로 갱신되게 한다.
        const existing = existingByKey.get(archiveMatchKey(p.url, p.barcode, p.productName, p.color));
        return existing ? { ...built, id: existing.id } : built;
      }));

      if (isFirebaseConfigured && db) {
        const firestore = db;
        try {
          await ensureSignedIn();
          await Promise.all(entries.map(entry => setDoc(doc(firestore, ARCHIVE_COLLECTION, entry.id), entry)));
        } catch (error) {
          console.error('상품목록 클라우드 저장 실패, 이 기기에만 저장합니다:', error);
          setArchivedProducts(prev => [...entries, ...prev.filter(e => !entries.some(ne => ne.id === e.id))]);
        }
      } else {
        setArchivedProducts(prev => [...entries, ...prev.filter(e => !entries.some(ne => ne.id === e.id))]);
      }
    })();
    return true;
  }, [archivedProducts, ensureArchiveRangeIncludesToday]);

  const handleArchiveProduct = useCallback((product: Product): boolean => {
    if (isBlankProductForArchive(product)) {
      alert('URL 또는 상품명이 있어야 상품목록에 저장할 수 있습니다.');
      return false;
    }
    return archiveProducts([product]);
  }, [archiveProducts]);

  // 저장(별표)은 클릭한 옵션 하나가 아니라 같은 URL 그룹의 옵션 전체를 한번에 상품목록에 저장한다.
  const handleArchiveProductGroup = useCallback((groupProducts: Product[]): boolean => {
    const saved = archiveProducts(groupProducts);
    if (!saved) alert('URL 또는 상품명이 있어야 상품목록에 저장할 수 있습니다.');
    return saved;
  }, [archiveProducts]);

  // 상품목록 화면에서 "기본 조회 기간"을 바꾸면, 다음에 앱을 열 때도 이 값을 기본으로 쓰도록
  // localStorage에 저장하고, 지금 보고 있는 화면도 바로 이 범위로 다시 불러온다.
  const handleChangeArchiveLookbackDays = useCallback((days: number) => {
    const safeDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : DEFAULT_ARCHIVE_LOOKBACK_DAYS;
    localStorage.setItem(ARCHIVE_LOOKBACK_DAYS_KEY, String(safeDays));
    setArchiveLookbackDays(safeDays);
    setArchiveDateRange(dateRangeFromLookbackDays(safeDays));
  }, []);

  const handleDeleteArchivedProduct = useCallback((id: string) => {
    if (isFirebaseConfigured && db) {
      const firestore = db;
      (async () => {
        try {
          await ensureSignedIn();
          await deleteDoc(doc(firestore, ARCHIVE_COLLECTION, id));
        } catch (error) {
          console.error('상품목록 삭제 실패(클라우드):', error);
        }
      })();
    } else {
      setArchivedProducts(prev => prev.filter(e => e.id !== id));
    }
  }, []);

  // 상품목록 화면에서 공급가/판매가/마진을 직접 클릭해 고친 값을 반영한다. 클라우드 연동 중이면
  // 문서를 병합 저장해서(onSnapshot이 다시 받아 화면에 반영) 다른 컴퓨터와도 값이 맞춰지고,
  // 아니면 이 기기의 상태를 바로 바꾼다(그러면 위 effect가 localStorage에 저장해준다).
  const handleUpdateArchivedProduct = useCallback((id: string, updates: Partial<ArchivedProduct>) => {
    if (isFirebaseConfigured && db) {
      const firestore = db;
      (async () => {
        try {
          await ensureSignedIn();
          await setDoc(doc(firestore, ARCHIVE_COLLECTION, id), updates, { merge: true });
        } catch (error) {
          console.error('상품목록 수정 실패(클라우드):', error);
        }
      })();
    } else {
      setArchivedProducts(prev => prev.map(e => (e.id === id ? { ...e, ...updates } : e)));
    }
  }, []);

  // 상품목록 화면의 "직접 추가" 버튼으로 만든, 자동 캡처 없이 사용자가 손으로 입력한 항목을
  // 저장한다. id/savedAt만 이 함수에서 채우고 나머지 값은 입력 폼에서 그대로 받는다.
  const handleAddManualArchivedProduct = useCallback((input: Omit<ArchivedProduct, 'id' | 'savedAt'>) => {
    const entry: ArchivedProduct = { ...input, id: generateId(), savedAt: new Date().toISOString() };
    ensureArchiveRangeIncludesToday();
    if (isFirebaseConfigured && db) {
      const firestore = db;
      (async () => {
        try {
          await ensureSignedIn();
          await setDoc(doc(firestore, ARCHIVE_COLLECTION, entry.id), entry);
        } catch (error) {
          console.error('상품목록 클라우드 저장 실패, 이 기기에만 저장합니다:', error);
          setArchivedProducts(prev => [entry, ...prev]);
          alert('클라우드에 저장하지 못해 이 컴퓨터에만 저장했습니다. 인터넷 연결을 확인해 주세요.');
        }
      })();
    } else {
      setArchivedProducts(prev => [entry, ...prev]);
    }
  }, [ensureArchiveRangeIncludesToday]);

  // "전체 삭제"는 지금 화면에 로드된(=선택된 조회 기간 안의) 항목만 지운다. 화면에 보이는
  // 개수와 확인창에 뜬 개수가 어긋나 기간 밖의 과거 데이터까지 통째로 지워지는 일이 없도록,
  // 전체 컬렉션을 조회하지 않고 archivedProducts에 있는 id만 지운다.
  const handleClearArchivedProducts = useCallback(() => {
    if (isFirebaseConfigured && db) {
      const firestore = db;
      const idsToDelete = archivedProducts.map(e => e.id);
      (async () => {
        try {
          await ensureSignedIn();
          await Promise.all(idsToDelete.map(id => deleteDoc(doc(firestore, ARCHIVE_COLLECTION, id))));
        } catch (error) {
          console.error('상품목록 삭제 실패(클라우드):', error);
        }
      })();
    } else {
      setArchivedProducts([]);
    }
  }, [archivedProducts]);

  // 웹페이지는 브라우저 보안 정책상 chrome:// 주소로 직접 이동시킬 수 없어서(클릭해도
  // 조용히 무시됨), 대신 주소를 클립보드에 복사해 사용자가 새 탭에 붙여넣도록 안내한다.
  const handleOpenExtensionsPage = useCallback(async () => {
    const url = 'chrome://extensions/';
    try {
      await navigator.clipboard.writeText(url);
      setExtensionsLinkCopied(true);
      setTimeout(() => setExtensionsLinkCopied(false), 2000);
    } catch (error) {
      console.error('클립보드 복사 실패:', error);
      alert(`브라우저 보안 정책상 웹페이지에서 ${url} 로 바로 이동할 수 없습니다.\n새 탭을 열고 주소창에 아래 주소를 붙여넣어 주세요.\n\n${url}`);
    }
  }, []);

  const expandProductGroup = useCallback((productId: string) => {
    setExpandedProductIds(prev => (prev.has(productId) ? prev : new Set(prev).add(productId)));
  }, []);

  // 그룹 전체를 펼치거나 접는다. 펼쳐진 상태인지는 그룹에 속한 상품 중 하나라도 id가 추적
  // 세트에 있는지로 판단하므로, 접을 때도 그룹에 속한 상품 id를 전부 세트에서 지워야 한다.
  const toggleGroupExpanded = useCallback((groupProductIds: string[]) => {
    setExpandedProductIds(prev => {
      const isExpanded = groupProductIds.some(id => prev.has(id));
      const next = new Set(prev);
      groupProductIds.forEach(id => (isExpanded ? next.delete(id) : next.add(id)));
      return next;
    });
  }, []);

  const handleAddProduct = useCallback(() => {
    // 새로 추가하는 행은 URL이 비어 있어 항상 자기 자신만의 새 옵션 그룹이므로(getProductGroupKey
    // 참고) 전체 행 개수와 상관없이 그 그룹의 첫 번째 옵션(001)으로 시작한다. 다른 상품이 이미
    // 몇 개든 이 상품의 옵션 번호는 001부터 다시 시작해야 나중에 옵션을 복사로 늘려도 어긋나지
    // 않는다(handleDuplicateProduct의 그룹별 번호 매기기와 짝을 맞춤).
    const newProduct = createNewProduct(1);
    setProducts(prev => [...prev, newProduct]);
    expandProductGroup(newProduct.id);
  }, [expandProductGroup]);

  const handleBulkThumbnailUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) {
      return;
    }

    const newProductsPromises = Array.from(files).map((file: File) => {
      return new Promise<Product>((resolve) => {
        const newProduct = createNewProduct();
        const lastDotIndex = file.name.lastIndexOf('.');
        const fileNameWithoutExtension = lastDotIndex > 0 ? file.name.substring(0, lastDotIndex) : file.name;
        
        newProduct.color = fileNameWithoutExtension;
        newProduct.thumbnailFile = file.name;

        const reader = new FileReader();
        reader.onloadend = () => {
          if (reader.result) {
            newProduct.thumbnailDataUrl = reader.result as string;
          }
          resolve(newProduct);
        };
        reader.readAsDataURL(file);
      });
    });

    Promise.all(newProductsPromises).then(newlyCreatedProducts => {
      setProducts(prev => {
        const isInitialEmptyProduct = prev.length === 1 &&
          !prev[0].productName &&
          !prev[0].url &&
          !prev[0].thumbnailDataUrl &&
          !prev[0].color;

        if (isInitialEmptyProduct) {
          return newlyCreatedProducts;
        } else {
          return [...prev, ...newlyCreatedProducts];
        }
      });
      newlyCreatedProducts.forEach(p => expandProductGroup(p.id));
    });

    e.target.value = ''; // Reset file input
  }, [expandProductGroup]);

  const handleBulkDetailImageUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) {
      return;
    }

    const filePromises = Array.from(files).map((file: File) => {
      return new Promise<{ file: File; dataUrl: string }>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          resolve({ file, dataUrl: reader.result as string });
        };
        reader.readAsDataURL(file);
      });
    });

    Promise.all(filePromises).then(loadedFiles => {
      const fileMap = new Map<string, { file: File; dataUrl: string }>();
      loadedFiles.forEach(({ file, dataUrl }) => {
        const lastDotIndex = file.name.lastIndexOf('.');
        const fileNameWithoutExtension = lastDotIndex > 0 ? file.name.substring(0, lastDotIndex) : file.name;
        fileMap.set(fileNameWithoutExtension, { file, dataUrl });
      });

      setProducts(prevProducts => {
        return prevProducts.map(product => {
          const match = fileMap.get(product.color);
          if (match) {
            return {
              ...product,
              detailFile: match.file.name,
              detailDataUrl: match.dataUrl,
              detailDataUrls: undefined,
            };
          }
          return product;
        });
      });
    });

    e.target.value = ''; // Reset file input
  }, []);


  const handleRemoveProduct = useCallback((productId: string) => {
    const target = products.find(p => p.id === productId);
    if (target) archiveProducts([target]);
    setProducts(prev => {
        if (prev.length <= 1) return prev;
        return prev.filter(p => p.id !== productId);
    });
  }, [products, archiveProducts]);

  const handleRemoveAllProducts = useCallback(() => {
    if (confirmResetAll) {
      archiveProducts(products);
      const resetProduct = createNewProduct(1);
      setProducts([resetProduct]);
      setExpandedProductIds(new Set([resetProduct.id]));
      setConfirmResetAll(false);
      if (resetAllTimeoutRef.current) {
        clearTimeout(resetAllTimeoutRef.current);
        resetAllTimeoutRef.current = null;
      }
    } else {
      setConfirmResetAll(true);
      resetAllTimeoutRef.current = window.setTimeout(() => {
        setConfirmResetAll(false);
        resetAllTimeoutRef.current = null;
      }, 3000);
    }
  }, [confirmResetAll, products, archiveProducts]);

  const handleDuplicateProduct = useCallback((productId: string) => {
    setProducts(prev => {
        const productIndex = prev.findIndex(p => p.id === productId);
        if (productIndex === -1) return prev;

        const productToCopy = prev[productIndex];
        // 복사로 만든 새 옵션은 원본과 같은 파일명을 그대로 물려받으면 옵션 그룹 안에서 번호가
        // 겹친다(예: 둘 다 001s.png) — 지금 그룹에 이미 있는 옵션 수 다음 번호로 새로 매긴다.
        const groupKey = getProductGroupKey(productToCopy);
        const groupSize = prev.filter(p => getProductGroupKey(p) === groupKey).length;
        const newProduct = { ...productToCopy, id: generateId(), barcode: generateBarcodeNumber(), ...numberedFileNames(groupSize + 1) };

        const newProducts = [...prev];
        newProducts.splice(productIndex + 1, 0, newProduct);
        return newProducts;
    });
    const source = products.find(p => p.id === productId);
    if (source) expandProductGroup(source.id);
  }, [products, expandProductGroup]);

  const handleProductChange = useCallback((productId: string, field: keyof Product, rawValue: string) => {
    // macOS는 한글을 자모 분리(NFD)로 다루는 경우가 많아(붙여넣기, 파일명 등) 입력값이 그대로
    // 저장되면 화면에는 정상으로 보여도 엑셀 등 조합을 자동으로 안 해주는 곳에서 깨져 보인다.
    // 저장 시점에 NFC로 정규화해두면(ASCII 값은 no-op) 이후 어디서 쓰이든 항상 정상 조합된다.
    const value = rawValue.normalize('NFC');
    setProducts(prev => {
      const source = prev.find(p => p.id === productId);
      if (!source) return prev;
      // URL/카테고리/견적서는 상품 하나가 아니라 같은 URL을 공유하는 옵션 그룹 전체에 동일하게
      // 적용한다(상세페이지와 같은 방식, getGroupProducts 참고). 그 외 필드는 이 상품 하나만 바뀐다.
      const groupKey = field === 'category' || field === 'quoteTemplateId' || field === 'url' ? getProductGroupKey(source) : null;

      return prev.map(p => {
        if (p.id !== productId && (groupKey === null || getProductGroupKey(p) !== groupKey)) return p;

        if (field === 'quoteTemplateId') {
          // 견적서를 선택하면 그 견적서에 등록된 "추가 항목 이름"들이 상품의 customFields에
          // 빈 값으로 자동 추가됩니다(값은 상품마다 직접 입력). 견적서를 다른 것으로 바꾸면
          // 이전 견적서 전용 항목은 제거되고 새 견적서의 항목으로 교체됩니다.
          const oldReg = quoteTemplateRegistrations.find(r => r.id === p.quoteTemplateId);
          const newReg = quoteTemplateRegistrations.find(r => r.id === value);
          const oldNames = oldReg?.customFieldNames || [];
          const newNames = newReg?.customFieldNames || [];

          const nextCustomFields = { ...p.customFields };
          oldNames.forEach(name => {
            if (!newNames.includes(name)) delete nextCustomFields[name];
          });
          newNames.forEach(name => {
            if (!(name in nextCustomFields)) nextCustomFields[name] = getAutoCustomFieldValue(name);
          });

          return { ...p, quoteTemplateId: value, customFields: nextCustomFields };
        }

        return { ...p, [field]: value };
      });
    });
  }, [quoteTemplateRegistrations]);

  const handleTogglePackageSizeSameAsProduct = useCallback((productId: string, sameAsProduct: boolean) => {
    setProducts(prev =>
      prev.map(p => (p.id === productId ? { ...p, packageSizeSameAsProduct: sameAsProduct } : p))
    );
  }, []);

  // 추가 항목(노출속성)은 옵션마다 똑같이 적어야 하는 값이 대부분이라(예: 높이), 그룹의 첫
  // 옵션에 입력하면 같은 그룹의 나머지 옵션에도 같이 채워 준다. 다만 "옵션마다 달라지는 항목"
  // (견적서에 지정된 노출속성 = optionFieldName)은 각 옵션의 고유값이므로 따라 적지 않는다.
  const handleSetProductCustomField = useCallback((productId: string, name: string, value: string) => {
    setProducts(prev => {
      const target = prev.find(p => p.id === productId);
      if (!target) return prev;

      const registration = quoteTemplateRegistrations.find(r => r.id === target.quoteTemplateId);
      const optionFieldName = registration?.optionFieldName || OPTION_FIELD_COLOR;
      const groupKey = getProductGroupKey(target);
      const isFirstOfGroup = prev.find(p => getProductGroupKey(p) === groupKey)?.id === productId;
      const followAlong = isFirstOfGroup && name !== optionFieldName;

      return prev.map(p => {
        if (p.id === productId) return { ...p, customFields: { ...p.customFields, [name]: value } };
        if (!followAlong || getProductGroupKey(p) !== groupKey) return p;
        // 이미 손으로 다르게 적어둔 옵션은 덮어쓰지 않는다.
        const current = (p.customFields || {})[name];
        if (current && current !== target.customFields?.[name]) return p;
        return { ...p, customFields: { ...p.customFields, [name]: value } };
      });
    });
  }, [quoteTemplateRegistrations]);

  const handleRemoveProductCustomField = useCallback((productId: string, name: string) => {
    setProducts(prev =>
      prev.map(p => {
        if (p.id !== productId || !(name in p.customFields)) return p;
        const { [name]: _removed, ...rest } = p.customFields;
        return { ...p, customFields: rest };
      })
    );
  }, []);

  const handleCopyFromAbove = useCallback((productId: string) => {
    setProducts(prev => {
        const productIndex = prev.findIndex(p => p.id === productId);

        if (productIndex < 1) { // Can't copy if it's the first item
            return prev;
        }

        const sourceProduct = prev[productIndex - 1];
        
        return prev.map((p, index) => {
            if (index === productIndex) {
                return {
                    ...p,
                    url: sourceProduct.url,
                    category: sourceProduct.category,
                    quoteTemplateId: sourceProduct.quoteTemplateId,
                    manufacturer: sourceProduct.manufacturer,
                    productName: sourceProduct.productName,
                    costPrice: sourceProduct.costPrice,
                    supplyPrice: sourceProduct.supplyPrice,
                    sellingPrice: sourceProduct.sellingPrice,
                    margin: sourceProduct.margin,
                    searchKeyword: sourceProduct.searchKeyword,
                    sku: sourceProduct.sku,
                    barcode: generateBarcodeNumber(),
                    sizeWidth: sourceProduct.sizeWidth,
                    sizeHeight: sourceProduct.sizeHeight,
                    sizeDepth: sourceProduct.sizeDepth,
                    weight: sourceProduct.weight,
                    quantity: sourceProduct.quantity,
                    detailFile: sourceProduct.detailFile,
                    detailDataUrl: sourceProduct.detailDataUrl,
                    detailDataUrls: sourceProduct.detailDataUrls,
                    material: sourceProduct.material,
                    countryOfOrigin: sourceProduct.countryOfOrigin,
                    importer: sourceProduct.importer,
                    recommendedAge: sourceProduct.recommendedAge,
                    asContact: sourceProduct.asContact,
                    cautionNote: sourceProduct.cautionNote,
                };
            }
            return p;
        });
    });
    const productIndex = products.findIndex(p => p.id === productId);
    if (productIndex > 0) {
      expandProductGroup(products[productIndex - 1].id);
    }
  }, [products, expandProductGroup]);

  const handleGenerateProposalExcel = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);

    try {
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'Product Manager App';
        workbook.created = new Date();
        
        const worksheet = workbook.addWorksheet('제안상품목록');

        const headers = [
            { header: '카테고리', key: 'category', width: 12 },
            { header: '썸네일', key: 'thumbnail', width: 15 },
            { header: 'URL', key: 'url', width: 12 },
            { header: '상품명', key: 'productName', width: 40 },
            { header: '제조사', key: 'manufacturer', width: 25 },
            { header: '원가', key: 'costPrice', width: 18 },
            { header: '공급가', key: 'supplyPrice', width: 18 },
            { header: '판매가', key: 'sellingPrice', width: 18 },
            { header: '마진', key: 'margin', width: 18 },
            { header: '마진율', key: 'marginRate', width: 12 },
        ];
        worksheet.columns = headers;

        const headerRow = worksheet.getRow(1);
        headerRow.height = 30;
        headerRow.eachCell(cell => {
            cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFE0E0E0' }
            };
            cell.font = { bold: true, size: 12, color: { argb: 'FF000000' } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
        });

        for (const [index, product] of products.entries()) {
            const rowIndex = index + 2;
            
            const costPrice = Number(product.costPrice) || 0;
            const supplyPrice = Number(product.supplyPrice) || 0;
            const margin = supplyPrice - costPrice;
            const marginRate = supplyPrice > 0 ? margin / supplyPrice : 0;

            const rowData = {
                category: product.category,
                url: product.url,
                productName: product.productName,
                manufacturer: product.manufacturer,
                costPrice: costPrice,
                supplyPrice: supplyPrice,
                sellingPrice: Number(product.sellingPrice) || 0,
                margin: margin,
                marginRate: marginRate,
            };

            const row = worksheet.addRow(rowData);
            row.height = 75;
            
            if (product.thumbnailDataUrl && product.thumbnailDataUrl.startsWith('data:image')) {
              try {
                  const dataUrlParts = product.thumbnailDataUrl.split(',');
                  const mimeTypePart = dataUrlParts[0];
                  const base64Data = dataUrlParts[1];
                  
                  const extensionMatch = mimeTypePart.match(/data:image\/(.+);/);
                  const extension = (extensionMatch ? extensionMatch[1] : 'png') as 'jpeg' | 'png' | 'gif';

                  if(base64Data && extension) {
                    const imageId = workbook.addImage({
                        base64: base64Data,
                        extension: extension,
                    });
                    worksheet.addImage(imageId, {
                        tl: { col: 1.2, row: rowIndex - 1 + 0.2 },
                        ext: { width: 90, height: 90 }
                    });
                  }
              } catch (e) {
                  console.error(`Failed to process image for product ${product.productName}:`, e);
                  worksheet.getCell(`B${rowIndex}`).value = '이미지\n오류';
              }
            } else {
               worksheet.getCell(`B${rowIndex}`).value = '이미지\n없음';
            }

            row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
                const headerKey = headers[colNumber - 1].key;
                const isPriceColumn = ['costPrice', 'supplyPrice', 'sellingPrice', 'margin'].includes(headerKey);
                const isUrlColumn = ['url'].includes(headerKey);
                const isRateColumn = headerKey === 'marginRate';
                
                cell.alignment = { 
                    vertical: 'middle', 
                    horizontal: isPriceColumn || isRateColumn ? 'right' : 'left', 
                    wrapText: !isUrlColumn, 
                    indent: 1 
                };

                if (colNumber === 2) cell.alignment.horizontal = 'center';
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
                if (isPriceColumn) {
                    cell.numFmt = '#,##0 "원"';
                } else if (isRateColumn) {
                    cell.numFmt = '0.00%';
                }
            });
        }
        
        if (products.length > 0) {
            worksheet.addRow([]); // spacer
            const totalRowIndex = products.length + 3;
            const totalRow = worksheet.getRow(totalRowIndex);
            totalRow.height = 25;
            
            const totalLabelCell = worksheet.getCell(`E${totalRowIndex}`);
            totalLabelCell.value = '합계';
            totalLabelCell.font = { bold: true, size: 12 };
            totalLabelCell.alignment = { vertical: 'middle', horizontal: 'center' };
            totalLabelCell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };


            const priceColumns = ['F', 'G', 'H', 'I'];
            priceColumns.forEach(col => {
                const cell = worksheet.getCell(`${col}${totalRowIndex}`);
                cell.value = { formula: `SUM(${col}2:${col}${products.length + 1})` };
                cell.numFmt = '#,##0 "원"';
                cell.font = { bold: true };
                cell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
            });
        }

        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `제안상품목록_${new Date().toISOString().slice(0,10)}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

    } catch (error) {
        console.error("Failed to generate Excel file:", error);
        alert("엑셀 파일 생성에 실패했습니다.");
    } finally {
        setIsExporting(false);
    }
  }, [products, isExporting]);

  const handleGenerateSampleExcel = useCallback(async () => {
    if (isSampleExporting) return;
    setIsSampleExporting(true);

    try {
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('상품등록양식');

        const headerRow1 = [
            null, '상품기본정보', null, null, null, null, null, null, null, // B-I
            '노출속성', // J
            '상품이미지정보', null, null, null, // K-N
            '상품가격정보', null, null, null, // O-R
            '상품부가정보', null, null, null, null, // S-W
            '물류입고정보', null, null, null, // X-AA
            '상품인증정보', null, null, null, null, // AB-AF
            '상품법적정보', ...Array(15).fill(null) // AG-AU
        ];
        
        const headerRow2 = [
            null, '상품명', 'URL', '상품 바코드', '모델명', '검색어', '브랜드', '색상', '수량', null,
            '대표이미지명', '상세이미지명', '이미지대체텍스트', null,
            '공급가', '판매가', '권장소비자가', '과세',
            '제조사', '거래타입', '수입여부', 'sku', null,
            '유통기한', '취급주의', '중량', '사이즈',
            '인증1', '인증2', '인증3', '인증4', '라벨',
            '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'
        ];
        
        worksheet.addRow(headerRow1);
        worksheet.addRow(headerRow2);

        worksheet.mergeCells('B1:I1');
        worksheet.mergeCells('K1:N1');
        worksheet.mergeCells('O1:R1');
        worksheet.mergeCells('S1:W1');
        worksheet.mergeCells('X1:AA1');
        worksheet.mergeCells('AB1:AF1');
        worksheet.mergeCells('AG1:AU1');

        const header1Style = {
            font: { color: { argb: 'FFFFFFFF' }, bold: true, size: 12 },
            alignment: { vertical: 'middle', horizontal: 'center' },
            border: { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }
        };
        const applyStyleToMergedRange = (range: string, style: object, fillColor: string) => {
            const [start] = range.split(':');
            const cell = worksheet.getCell(start);
            cell.style = style;
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillColor } };
        };
        
        applyStyleToMergedRange('B1:I1', header1Style, 'FF4472C4');
        worksheet.getCell('J1').style = header1Style;
        worksheet.getCell('J1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };

        applyStyleToMergedRange('K1:N1', header1Style, 'FF70AD47');
        applyStyleToMergedRange('O1:R1', header1Style, 'FF70AD47');
        applyStyleToMergedRange('S1:W1', header1Style, 'FF70AD47');
        applyStyleToMergedRange('X1:AA1', header1Style, 'FF70AD47');
        applyStyleToMergedRange('AB1:AF1', header1Style, 'FFFF0000');
        applyStyleToMergedRange('AG1:AU1', header1Style, 'FF4472C4');


        const row2 = worksheet.getRow(2);
        row2.height = 25;
        row2.eachCell({ includeEmpty: true }, cell => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
            cell.font = { bold: true };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
        });

        const columnWidths = [5, 30, 40, 30, 30, 20, 15, 10, 10, 5, 20, 20, 30, 5, 15, 15, 15, 10, 20, 15, 15, 15, 5, 15, 15, 15, 20, 15, 15, 15, 15, 20, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
        columnWidths.forEach((width, index) => {
            if (worksheet.getColumn(index + 1)) worksheet.getColumn(index + 1).width = width;
        });

        products.forEach(product => {
            const sizeString = [product.sizeWidth, product.sizeHeight, product.sizeDepth].filter(Boolean).join('*');
            const weightString = product.weight ? `${product.weight}g` : '';
            
            let labelFileName = '';
            if (product.detailFile) {
                const lastDotIndex = product.detailFile.lastIndexOf('.');
                const baseName = lastDotIndex !== -1 ? product.detailFile.substring(0, lastDotIndex) : product.detailFile;
                labelFileName = `${baseName}_l.png`;
            }

            const combinedProductName = [product.productName, product.color].filter(Boolean).join(', ');

            const rowData = [
                null,
                combinedProductName,
                product.url,
                '바코드 없음(쿠팡 바코드 생성 요청)',
                product.productName,
                product.searchKeyword,
                '주노엘',
                product.color,
                `${product.quantity || 1}개`,
                null,
                product.thumbnailFile,
                product.detailFile,
                product.productName,
                null,
                Number(product.supplyPrice) || '',
                Number(product.sellingPrice) || '',
                '',
                '과세',
                '주노엘협력사',
                '제조사',
                '수입상품',
                product.sku,
                null,
                '0',
                '해당사항없음',
                weightString,
                sizeString,
                '해당사항없음',
                '해당사항없음',
                '해당사항없음',
                '해당사항없음',
                labelFileName,
                ...Array(15).fill('상세페이지 참조')
            ];
            
            const row = worksheet.addRow(rowData);
            row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
                cell.alignment = { vertical: 'middle', horizontal: 'left', indent: colNumber > 1 ? 1 : 0, wrapText: true };
            });
        });

        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `상품등록샘플_${new Date().toISOString().slice(0,10)}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    } catch (error) {
        console.error("Failed to generate sample Excel file:", error);
        alert("샘플 엑셀 파일 생성에 실패했습니다.");
    } finally {
        setIsSampleExporting(false);
    }
}, [products, isSampleExporting]);


  const openLabelModal = useCallback((product: Product) => {
    setCurrentProductForLabel(product);
    setIsLabelModalOpen(true);
    setGeneratedLabelImage(null);
  }, []);

  const closeLabelModal = useCallback(() => {
    setIsLabelModalOpen(false);
    setCurrentProductForLabel(null);
    setGeneratedLabelImage(null);
  }, []);

  const downloadImage = useCallback(() => {
    if (!generatedLabelImage) return;
    saveDataUrlInProductFolder(
      generatedLabelImage,
      productFolderName(currentProductForLabel),
      currentProductForLabel?.labelFile || `${currentProductForLabel?.productName || 'product'}_label.png`
    );
  }, [generatedLabelImage, currentProductForLabel]);

  useEffect(() => {
    const generateLabel = async () => {
      if (currentProductForLabel && isLabelModalOpen && labelRef.current) {
        setIsGenerating(true);
        try {
          const canvas = await withTimeout<any>(
            withInlineImageMetrics(() => html2canvas(labelRef.current, { scale: 2, backgroundColor: null, onclone: stripClonedScripts })),
            20000,
            '라벨 이미지 생성'
          );
          setGeneratedLabelImage(canvas.toDataURL('image/png'));
        } catch (error) {
          console.error("Error generating image:", error);
          alert("이미지 생성에 실패했습니다.");
        } finally {
          setIsGenerating(false);
        }
      }
    };

    if (currentProductForLabel && isLabelModalOpen) {
      setTimeout(generateLabel, 100);
    }
  }, [currentProductForLabel, isLabelModalOpen]);

  const openBarcodeLabelModal = useCallback((product: Product) => {
    setCurrentProductForBarcodeLabel(product);
    setIsBarcodeLabelModalOpen(true);
    setGeneratedBarcodeLabelImage(null);
  }, []);

  const closeBarcodeLabelModal = useCallback(() => {
    setIsBarcodeLabelModalOpen(false);
    setCurrentProductForBarcodeLabel(null);
    setGeneratedBarcodeLabelImage(null);
  }, []);

  const downloadBarcodeLabelImage = useCallback(() => {
    if (!generatedBarcodeLabelImage) return;
    saveDataUrlInProductFolder(
      generatedBarcodeLabelImage,
      productFolderName(currentProductForBarcodeLabel),
      `${currentProductForBarcodeLabel?.productName || 'product'}_바코드라벨.png`
    );
  }, [generatedBarcodeLabelImage, currentProductForBarcodeLabel]);

  useEffect(() => {
    const generateBarcodeLabel = async () => {
      if (currentProductForBarcodeLabel && isBarcodeLabelModalOpen && barcodeLabelRef.current) {
        setIsGeneratingBarcodeLabel(true);
        try {
          const canvas = await withTimeout<any>(
            withInlineImageMetrics(() => html2canvas(barcodeLabelRef.current, { scale: 2, backgroundColor: null, onclone: stripClonedScripts })),
            20000,
            '바코드 라벨 이미지 생성'
          );
          setGeneratedBarcodeLabelImage(canvas.toDataURL('image/png'));
        } catch (error) {
          console.error("Error generating barcode label image:", error);
          alert("바코드 라벨 이미지 생성에 실패했습니다.");
        } finally {
          setIsGeneratingBarcodeLabel(false);
        }
      }
    };

    if (currentProductForBarcodeLabel && isBarcodeLabelModalOpen) {
      setTimeout(generateBarcodeLabel, 100);
    }
  }, [currentProductForBarcodeLabel, isBarcodeLabelModalOpen]);

  // Renders the given product into the off-screen ProductLabel (mounted below) and captures it with
  // html2canvas, resolving with the resulting data URL — used by 통합다운 to grab the "라벨" image
  // without opening the visible label modal.
  const captureLabelImage = useCallback((product: Product): Promise<string | null> => {
    return new Promise(resolve => {
      labelCaptureResolveRef.current = resolve;
      setLabelCaptureProduct(product);
    });
  }, []);

  useEffect(() => {
    if (!labelCaptureProduct) return;
    let cancelled = false;
    (async () => {
      await new Promise(r => setTimeout(r, 100));
      if (cancelled || !hiddenLabelCaptureRef.current) {
        labelCaptureResolveRef.current?.(null);
        labelCaptureResolveRef.current = null;
        setLabelCaptureProduct(null);
        return;
      }
      try {
        const canvas = await withTimeout<any>(
          withInlineImageMetrics(() => html2canvas(hiddenLabelCaptureRef.current, { scale: 2, backgroundColor: null, onclone: stripClonedScripts })),
          20000,
          '라벨 이미지 캡처(통합다운)'
        );
        labelCaptureResolveRef.current?.(canvas.toDataURL('image/png'));
      } catch (error) {
        console.error('라벨 이미지 생성 실패 (통합다운):', error);
        labelCaptureResolveRef.current?.(null);
      } finally {
        labelCaptureResolveRef.current = null;
        setLabelCaptureProduct(null);
      }
    })();
    return () => { cancelled = true; };
  }, [labelCaptureProduct]);

  const openMarginCalculator = useCallback((productId: string) => {
    setMarginCalculatorState({ isOpen: true, productId: productId });
  }, []);

  const closeMarginCalculator = useCallback(() => {
      setMarginCalculatorState({ isOpen: false, productId: null });
  }, []);

  const handleSaveMarginCalculator = useCallback((data: { costPrice: string; supplyPrice: string; sellingPrice: string; margin: string; }) => {
      if (marginCalculatorState.productId === null) return;
      
      const productId = marginCalculatorState.productId;
      setProducts(prev => prev.map(p => 
        p.id === productId ? { 
            ...p,
            costPrice: data.costPrice,
            supplyPrice: data.supplyPrice,
            sellingPrice: data.sellingPrice,
            margin: data.margin,
        } : p
      ));

      closeMarginCalculator();
  }, [marginCalculatorState.productId, closeMarginCalculator]);

  const handleSaveQuoteFixedValues = useCallback((values: QuoteFixedValues) => {
    setQuoteFixedValues(values);
    try {
      localStorage.setItem('quoteFixedValues', JSON.stringify(values));
    } catch (error) {
      console.error("Failed to save quote fixed values to localStorage", error);
    }
  }, []);

  // 카테고리는 견적서와 독립적으로 저장/관리됩니다. 이 함수로 추가된 카테고리는
  // handleDeleteCategory를 통해 사용자가 직접 삭제하기 전까지는 절대 사라지지 않습니다.
  // Firebase가 설정돼 있으면 클라우드에도 함께 등록해서 다른 컴퓨터에도 바로 보이게 합니다.
  const handleRegisterCategory = useCallback((category: string) => {
    const trimmed = category.trim();
    if (!trimmed) return;

    setCategories(prev => (prev.includes(trimmed) ? prev : [...prev, trimmed]));

    if (isFirebaseConfigured && db) {
      const firestore = db;
      (async () => {
        try {
          await ensureSignedIn();
          await setDoc(doc(firestore, CATEGORY_COLLECTION, trimmed), { name: trimmed, createdAt: Date.now() });
        } catch (error) {
          console.error('카테고리 클라우드 저장 실패, 이 기기에만 저장됩니다:', error);
        }
      })();
    }
  }, []);

  const handleDeleteCategory = useCallback((category: string) => {
    setCategories(prev => prev.filter(c => c !== category));

    if (isFirebaseConfigured && db) {
      const firestore = db;
      (async () => {
        try {
          await ensureSignedIn();
          await deleteDoc(doc(firestore, CATEGORY_COLLECTION, category));
        } catch (error) {
          console.error('카테고리 클라우드 삭제 실패:', error);
        }
      })();
    }
  }, []);

  const handleAddQuoteTemplateRegistration = useCallback((category: string, file: File, customFieldNames: string[], optionFieldName: string) => {
    const reader = new FileReader();
    reader.onloadend = async () => {
      if (!reader.result) return;

      // 이번에 새로 등록하는 견적서의 6행에 "필수"로 적힌 항목 중 제안서 입력 항목에 없는 것만
      // 추가 항목 이름에 자동으로 더해줍니다. 카테고리마다 달라서, 사람이 매번 직접 등록하지
      // 않아도 되게 합니다.
      let finalCustomFieldNames = customFieldNames;
      try {
        const template = getQuoteTemplates(quoteFixedValues)[0];
        if (template) {
          const extraLabels = await computeMissingRequiredLabels(
            reader.result as string,
            finalCustomFieldNames,
            template
          );
          if (extraLabels.length > 0) finalCustomFieldNames = [...finalCustomFieldNames, ...extraLabels];
        }
      } catch (error) {
        console.error("Failed to compare exposure attribute columns against base labels", error);
      }

      const newRegistration: QuoteTemplateRegistration = {
        id: generateId(),
        category,
        fileName: file.name,
        fileDataUrl: reader.result as string,
        customFieldNames: finalCustomFieldNames,
        optionFieldName,
        createdAt: Date.now(),
      };

      try {
        // IndexedDB에 먼저 확실히 저장한 뒤에만 화면 상태와 카테고리를 반영합니다.
        // 저장에 실패하면(예: 저장 공간 부족) 조용히 사라지지 않고 바로 알려줍니다.
        await putQuoteTemplate(newRegistration);
        setQuoteTemplateRegistrations(prev => [...prev, newRegistration]);
        // 견적서를 나중에 삭제하더라도 카테고리는 레지스트리에 남아있도록 별도로 등록합니다.
        handleRegisterCategory(category);
        putQuoteTemplateRemote(newRegistration).catch(error => {
          console.error('견적서 클라우드 저장 실패, 이 기기에만 저장됩니다:', error);
        });
      } catch (error) {
        console.error("Failed to save quote template to IndexedDB", error);
        alert(`견적서 저장에 실패했습니다. 새로고침하면 이 견적서는 사라집니다.\n오류: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    reader.onerror = () => {
      console.error("Failed to read quote template file", reader.error);
      alert('견적서 파일을 읽는 데 실패했습니다.');
    };
    reader.readAsDataURL(file);
  }, [handleRegisterCategory, quoteFixedValues]);

  // 견적서(registrationId)의 customFieldNames에 새로 추가된 이름(newNames)을, 지금 그 견적서를
  // 선택해서 쓰고 있는 상품들의 customFields에도 빈 값으로 채워 넣습니다. 견적서를 처음 선택할
  // 때는 handleProductChange가 채워주지만, 이미 견적서를 선택해둔 상품은 그 뒤에 견적서 쪽
  // 항목이 추가돼도 자동으로 반영되지 않으므로(quoteTemplateId 값 자체는 안 바뀌니까), 항목이
  // 추가되는 지점(다시 비교 / 추가 항목 이름 수정)마다 이 함수로 직접 동기화해줍니다.
  const syncNewCustomFieldNamesToProducts = useCallback((registrationId: string, newNames: string[]) => {
    if (newNames.length === 0) return;
    setProducts(prev => prev.map(p => {
      if (p.quoteTemplateId !== registrationId) return p;
      const nextCustomFields = { ...p.customFields };
      let changed = false;
      newNames.forEach(name => {
        if (!(name in nextCustomFields)) {
          nextCustomFields[name] = getAutoCustomFieldValue(name);
          changed = true;
        }
      });
      return changed ? { ...p, customFields: nextCustomFields } : p;
    }));
  }, []);

  // 이미 등록된 견적서 하나의 필수 항목(6행)을 제안서 입력 항목과 다시
  // 비교해서, 입력 항목에는 없는 것을 추가 항목 이름에 채워 넣습니다. 새로
  // 견적서를 등록할 때는 자동으로 비교되지만(handleAddQuoteTemplateRegistration), 이 기능이
  // 생기기 전에 등록해둔 견적서는 자동으로 다시 비교되지 않으므로, 사용자가 이 버튼으로 직접
  // 다시 비교해 누락된 항목을 채워 넣을 수 있게 합니다.
  const handleResyncExposureAttributeColumns = useCallback(async (id: string) => {
    const target = quoteTemplateRegistrations.find(r => r.id === id);
    if (!target) return;

    try {
      const template = getQuoteTemplates(quoteFixedValues)[0];
      const existingNames = target.customFieldNames || [];
      const extraLabels = await computeMissingRequiredLabels(
        target.fileDataUrl,
        existingNames,
        template
      );
      if (extraLabels.length === 0) {
        alert('제안서 입력 항목과 비교했을 때 새로 추가할 필수 항목이 없습니다.');
        return;
      }
      const nextRegistration = { ...target, customFieldNames: [...existingNames, ...extraLabels] };
      await putQuoteTemplate(nextRegistration);
      setQuoteTemplateRegistrations(prev => prev.map(r => (r.id === id ? nextRegistration : r)));
      putQuoteTemplateRemote(nextRegistration).catch(error => console.error('견적서 클라우드 저장 실패:', error));
      syncNewCustomFieldNamesToProducts(id, extraLabels);
      alert(`다음 항목을 추가했습니다: ${extraLabels.join(', ')}`);
    } catch (error) {
      console.error("Failed to resync exposure attribute columns against base labels", error);
      alert(`필수 항목을 다시 비교하는 데 실패했습니다.\n오류: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [quoteTemplateRegistrations, quoteFixedValues, syncNewCustomFieldNamesToProducts]);

  // 카테고리 견적서 찾기로 받아온 양식은 "등록"하지 않는다. 상품마다 카테고리가 달라서
  // 목록에 쌓이기만 하고 다시 쓸 일이 없기 때문이다. 대신 이 상품 그룹에만 몰래 붙여두고
  // (hidden), 견적서 생성/통합다운이 값을 채워 넣는 데만 쓴다.
  const registerCategoryQuote = useCallback(async (productId: string, category: string, file: File) => {
    try {
      const fileDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error || new Error('견적서 파일을 읽지 못했습니다.'));
        reader.readAsDataURL(file);
      });

      // 견적서 6행에 "필수"인데 제안서 입력 항목에 없는 것(높이, 출시 연도 등)을 항목 이름으로 뽑아둬야
      // 상품에 그 칸이 생기고, 값이 빠짐없이 채워진다.
      let customFieldNames: string[] = [];
      try {
        const template = getQuoteTemplates(quoteFixedValues)[0];
        if (template) customFieldNames = await computeMissingRequiredLabels(fileDataUrl, [], template);
      } catch (error) {
        console.error('필수 항목 비교 실패:', error);
      }

      const registration: QuoteTemplateRegistration = {
        id: generateId(),
        category,
        fileName: file.name,
        fileDataUrl,
        customFieldNames,
        optionFieldName: OPTION_FIELD_COLOR,
        createdAt: Date.now(),
        hidden: true,
      };

      // 새로고침 후에도 통합다운이 되도록 IndexedDB에는 남기되, 클라우드/카테고리 목록에는
      // 올리지 않는다. 같은 그룹에서 전에 받아둔 임시 양식은 정리한다.
      const target = products.find(p => p.id === productId);
      const groupKey = target ? getProductGroupKey(target) : null;
      const previousIds = products
        .filter(p => groupKey !== null && getProductGroupKey(p) === groupKey && p.quoteTemplateId)
        .map(p => p.quoteTemplateId);
      const staleIds = quoteTemplateRegistrations
        .filter(r => r.hidden && previousIds.includes(r.id))
        .map(r => r.id);

      await putQuoteTemplate(registration);
      await Promise.all(staleIds.map(id => deleteQuoteTemplate(id).catch(() => undefined)));

      setQuoteTemplateRegistrations(prev => [...prev.filter(r => !staleIds.includes(r.id)), registration]);
      // 1688 값을 채우면서 방금 만들어진 행은 위 products(한 박자 전 값)에 없을 수 있어,
      // 어느 그룹에 붙일지는 최신 목록에서 다시 구한다.
      setProducts(prev => {
        const fresh = prev.find(p => p.id === productId);
        if (!fresh) return prev;
        const key = getProductGroupKey(fresh);
        return prev.map(p => (
          getProductGroupKey(p) === key
            ? {
                ...p,
                category,
                quoteTemplateId: registration.id,
                customFields: {
                  ...(p.customFields || {}),
                  ...Object.fromEntries(customFieldNames.map(name => [name, (p.customFields || {})[name] || getAutoCustomFieldValue(name)])),
                },
              }
            : p
        ));
      });
    } catch (error) {
      console.error('카테고리 견적서 적용 실패:', error);
      alert(`받아온 견적서를 적용하지 못했습니다.\n${error instanceof Error ? error.message : String(error)}`);
    }
  }, [products, quoteTemplateRegistrations, quoteFixedValues]);

  const handleCategoryQuoteDownloaded = useCallback(async (category: string, file: File) => {
    const productId = categoryFinderProductId;
    setCategoryFinderProductId(null);
    if (!productId) return;
    await registerCategoryQuote(productId, category, file);
  }, [categoryFinderProductId, registerCategoryQuote]);

  // 1688 캡처 창의 "견적서 찾기"로 미리 받아둔 견적서를 가져와 이 상품에 등록한다. 파일은 사진과
  // 마찬가지로 확장 저장소에 들어 있고, 여기서 한 번 가져가면 저장소에서 지워진다.
  const applyPendingCategoryQuote = useCallback(async (productId: string, meta: any) => {
    const pending = await requestPendingCategoryQuote();
    if (!pending || !pending.dataUrl) return;

    const path = String(pending.path || (meta && meta.path) || '');
    // 카테고리 이름은 경로의 마지막 조각(예: "일반노트")을 쓴다.
    const lastSegment = path.split('>').pop()?.trim() || '카테고리';
    // 파일 이름은 검색에 쓴 키워드로 둔다(쿠팡이 주는 이름은 카테고리 구분이 안 된다).
    const fileName = `${pending.keyword || (meta && meta.keyword) || lastSegment}_견적서.xlsx`;

    try {
      // zip으로 내려오면 그 안의 엑셀을 꺼내 쓴다.
      const file = await unwrapDownloadedQuote(dataUrlToFile(pending.dataUrl, fileName), fileName);

      // 견적서의 카테고리 칸은 드롭다운이라, 파일에 든 목록의 값을 그대로 넣어야 한다.
      // 1688 창에서 이미 골랐으면(확장이 파일을 열어 목록을 보여준다) 그 값을 그대로 쓴다.
      const pickedInExtension = meta && meta.category ? String(meta.category) : '';
      let category = pickedInExtension || lastSegment;
      const template = !pickedInExtension ? getQuoteTemplates(quoteFixedValues)[0] : null;
      if (template) {
        try {
          const fileDataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          });
          const options = await readCategoryDropdownOptions(fileDataUrl, template);
          if (options.length === 1) {
            category = options[0];
          } else if (options.length > 1) {
            // 어느 카테고리로 넣을지는 사람이 골라야 한다(경로의 마지막 조각과 딱 맞는 값이
            // 있어도, 같은 이름이 여러 대분류 밑에 있을 수 있다).
            const picked = await new Promise<string | null>(resolve => setCategoryPick({ options, resolve }));
            category = picked || options.find(option => option === lastSegment) || options[0];
          }
        } catch (error) {
          console.error('카테고리 목록을 읽지 못했습니다:', error);
        }
      }

      await registerCategoryQuote(productId, category, file);
    } catch (error) {
      console.error('1688 창에서 받아둔 견적서 적용 실패:', error);
      alert(`1688 창에서 받아둔 견적서를 적용하지 못했습니다.\n${error instanceof Error ? error.message : String(error)}`);
    }
  }, [quoteFixedValues, registerCategoryQuote]);

  const handleUpdateQuoteTemplateCustomFieldNames = useCallback((id: string, customFieldNames: string[]) => {
    const target = quoteTemplateRegistrations.find(r => r.id === id);
    if (!target) return;
    const updated = { ...target, customFieldNames };

    putQuoteTemplate(updated).catch(error => {
      console.error("Failed to update quote template in IndexedDB", error);
      alert(`견적서 항목 수정에 실패했습니다.\n오류: ${error instanceof Error ? error.message : String(error)}`);
    });
    putQuoteTemplateRemote(updated).catch(error => console.error('견적서 클라우드 저장 실패:', error));

    setQuoteTemplateRegistrations(prev => prev.map(r => (r.id === id ? updated : r)));

    const addedNames = customFieldNames.filter(name => !(target.customFieldNames || []).includes(name));
    syncNewCustomFieldNamesToProducts(id, addedNames);
  }, [quoteTemplateRegistrations, syncNewCustomFieldNamesToProducts]);

  const handleUpdateQuoteTemplateOptionFieldName = useCallback((id: string, optionFieldName: string) => {
    setQuoteTemplateRegistrations(prev => {
      const target = prev.find(r => r.id === id);
      if (!target) return prev;
      const updated = { ...target, optionFieldName };

      putQuoteTemplate(updated).catch(error => {
        console.error("Failed to update quote template in IndexedDB", error);
        alert(`견적서 항목 수정에 실패했습니다.\n오류: ${error instanceof Error ? error.message : String(error)}`);
      });
      putQuoteTemplateRemote(updated).catch(error => console.error('견적서 클라우드 저장 실패:', error));

      return prev.map(r => (r.id === id ? updated : r));
    });
  }, []);

  // 견적서 삭제는 등록된 카테고리 목록에 영향을 주지 않습니다. 카테고리는 오직
  // handleDeleteCategory를 통해서만, 즉 사용자가 명시적으로 삭제할 때만 사라집니다.
  const handleDeleteQuoteTemplateRegistration = useCallback(async (id: string) => {
    try {
      await deleteQuoteTemplate(id);
      deleteQuoteTemplateRemote(id).catch(error => console.error('견적서 클라우드 삭제 실패:', error));
      setQuoteTemplateRegistrations(prev => {
        const target = prev.find(r => r.id === id);
        const namesToRemove = target?.customFieldNames || [];

        setProducts(prevProducts => prevProducts.map(p => {
          if (p.quoteTemplateId !== id) return p;
          const nextCustomFields = { ...p.customFields };
          namesToRemove.forEach(name => delete nextCustomFields[name]);
          return { ...p, quoteTemplateId: '', customFields: nextCustomFields };
        }));

        return prev.filter(r => r.id !== id);
      });
    } catch (error) {
      console.error("Failed to delete quote template from IndexedDB", error);
      alert(`견적서 삭제에 실패했습니다.\n오류: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, []);

  // 같은 카테고리로 여러 번 등록된 견적서 중, 카테고리별로 가장 최근(createdAt) 것 하나만
  // 남기고 나머지를 지웁니다. createdAt이 없는 구버전 항목들만 있는 카테고리는 현재 목록
  // 순서상 마지막 항목을 최신으로 간주합니다.
  const handleCleanupDuplicateQuoteTemplates = useCallback(async () => {
    const byCategory = new Map<string, QuoteTemplateRegistration[]>();
    quoteTemplateRegistrations.forEach(r => {
      const list = byCategory.get(r.category) || [];
      list.push(r);
      byCategory.set(r.category, list);
    });

    const idsToDelete: string[] = [];
    byCategory.forEach(list => {
      if (list.length <= 1) return;
      const keeper = list.reduce((latest, cur) => {
        const latestTime = latest.createdAt ?? -1;
        const curTime = cur.createdAt ?? -1;
        return curTime >= latestTime ? cur : latest;
      });
      list.forEach(r => {
        if (r.id !== keeper.id) idsToDelete.push(r.id);
      });
    });

    if (idsToDelete.length === 0) {
      alert('정리할 중복 견적서가 없습니다.');
      return;
    }

    if (!window.confirm(`카테고리별로 최신 견적서 1개만 남기고 ${idsToDelete.length}개를 삭제하시겠습니까?\n(상품에서 삭제되는 견적서를 사용 중이었다면 선택이 해제됩니다.)`)) {
      return;
    }

    try {
      for (const id of idsToDelete) {
        await deleteQuoteTemplate(id);
        deleteQuoteTemplateRemote(id).catch(error => console.error('견적서 클라우드 삭제 실패:', error));
      }
      const deletedIds = new Set(idsToDelete);
      setQuoteTemplateRegistrations(prev => {
        const removedNames = new Map<string, string[]>();
        prev.forEach(r => {
          if (deletedIds.has(r.id)) removedNames.set(r.id, r.customFieldNames || []);
        });

        setProducts(prevProducts => prevProducts.map(p => {
          if (!p.quoteTemplateId || !deletedIds.has(p.quoteTemplateId)) return p;
          const nextCustomFields = { ...p.customFields };
          (removedNames.get(p.quoteTemplateId) || []).forEach(name => delete nextCustomFields[name]);
          return { ...p, quoteTemplateId: '', customFields: nextCustomFields };
        }));

        return prev.filter(r => !deletedIds.has(r.id));
      });
    } catch (error) {
      console.error("Failed to clean up duplicate quote templates from IndexedDB", error);
      alert(`중복 견적서 정리에 실패했습니다.\n오류: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [quoteTemplateRegistrations]);

  const runGenerateProductQuote = useCallback(async (productId: string) => {
    const product = products.find(p => p.id === productId);
    if (!product) return;

    if (!product.quoteTemplateId) {
      alert('먼저 이 상품에 사용할 견적서를 선택해주세요.');
      return;
    }

    const registration = quoteTemplateRegistrations.find(r => r.id === product.quoteTemplateId);
    if (!registration) {
      alert('선택된 견적서를 찾을 수 없습니다. 견적서를 다시 선택해주세요.');
      return;
    }

    // 옵션(색상 등)이 여러 개면 같은 URL 그룹의 옵션 전체를 한 견적서 파일에 옵션당 한 행씩
    // 함께 채운다(fillQuoteWorkbook은 products 배열 순서대로 dataStartRowNumber부터 한 행씩 씀).
    const groupKey = getProductGroupKey(product);
    const groupProducts = withSharedGroupFiles(products.filter(p => getProductGroupKey(p) === groupKey));

    setGeneratingProductQuoteId(productId);
    try {
      const template = getQuoteTemplates(quoteFixedValues)[0];
      if (!template) {
        throw new Error('사용 가능한 견적서 양식이 없습니다.');
      }

      const arrayBuffer = dataUrlToArrayBuffer(registration.fileDataUrl);

      // 이 견적서 파일이 필수로 요구하는 항목 중, 아직 상품에 없는 항목(예: 출시 연도, 계절)이
      // 있으면 자동으로 추가 항목 칸을 만들어줍니다. (출시 연도처럼 자동으로 정할 수 있는 값은
      // 바로 채우고, 나머지는 빈 채로 만들어 상품 행에서 바로 입력할 수 있게 합니다.)
      const ensuredProducts = await ensureRequiredCustomFields(arrayBuffer, template, groupProducts);
      const changedProducts = ensuredProducts.filter((p, i) => p !== groupProducts[i]);
      if (changedProducts.length > 0) {
        const changedById = new Map(changedProducts.map(p => [p.id, p]));
        setProducts(prev => prev.map(p => changedById.get(p.id) ?? p));
      }

      const requiredGaps = await findMissingRequiredCells(arrayBuffer, template, ensuredProducts);
      if (requiredGaps.length > 0) {
        setRequiredFieldGaps(requiredGaps);
        return;
      }

      const buffer = await fillQuoteWorkbook(arrayBuffer, template, ensuredProducts);

      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${product.productName || '상품'}_견적서_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // 그룹 안에서 라벨 이미지를 가진 옵션들을 순서대로 이어서 내려받는다(견적서 파일은 하나지만
      // 라벨은 옵션마다 바코드/SKU가 달라 옵션별로 따로 필요하다).
      const labelTargets = ensuredProducts.filter(p => p.labelDataUrl);
      labelTargets.forEach((p, i) => {
        const labelExt = p.labelFile.split('.').pop()?.split(/[?#]/)[0] || p.labelDataUrl!.match(/^data:image\/(\w+);/)?.[1] || 'png';
        setTimeout(() => {
          const labelLink = document.createElement('a');
          labelLink.href = p.labelDataUrl as string;
          labelLink.download = `${p.productName || '상품'}_라벨.${labelExt}`;
          document.body.appendChild(labelLink);
          labelLink.click();
          document.body.removeChild(labelLink);
        }, 300 * (i + 1));
      });
    } catch (error) {
      console.error("Failed to generate product quote:", error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      alert(`견적서 생성에 실패했습니다: ${errorMessage}`);
    } finally {
      setGeneratingProductQuoteId(null);
    }
  }, [products, quoteTemplateRegistrations, quoteFixedValues]);

  const handleGenerateProductQuote = useCallback((productId: string) => {
    const product = products.find(p => p.id === productId);
    if (!product) return;

    // 견적서가 옵션 그룹 전체를 한 파일로 채우므로(runGenerateProductQuote 참고), 필수 항목도
    // 클릭한 옵션 하나가 아니라 그룹 전체를 대상으로 확인한다.
    const groupKey = getProductGroupKey(product);
    const groupProducts = products.filter(p => getProductGroupKey(p) === groupKey);
    if (collectMissingFields(groupProducts).length > 0) {
      setMissingFieldsProductId(productId);
      return;
    }

    runGenerateProductQuote(productId);
  }, [products, runGenerateProductQuote]);

  // 통합다운: 상품명 폴더 안에 라벨이미지, 견적서를 그대로, 대표/상세 이미지는 압축(zip)해서 함께 저장.
  // 각 항목은 준비된 것만 담고, 없는 항목(견적서 템플릿 미선택, 라벨/이미지 없음 등)은 조용히 건너뛴다.
  // 클릭한 옵션 하나가 아니라 같은 URL 그룹의 옵션 전체를 대상으로 한다: 견적서는 옵션당 한 행씩
  // 그룹 전체가 한 파일에(runGenerateProductQuote와 동일한 방식), 대표이미지·라벨은 옵션마다 SKU/
  // 색상이 달라 옵션별로 하나씩, 상세이미지는 그룹 전체가 공유하는 한 장이라 한 번만 담는다.
  // filesOnly면 파일만 폴더에 저장하고 끝낸다 — 쿠팡 제안도, 상품목록 저장 확인창도 띄우지
  // 않는다(이미 저장해둔 상품목록을 건드리지 않는다). 아이콘 버튼으로 따로 부른다.
  const handleIntegratedDownload = useCallback(async (productId: string, filesOnly = false) => {
    if (integratedDownloadingId) return;
    const product = products.find(p => p.id === productId);
    if (!product) return;

    const groupKey = getProductGroupKey(product);
    const groupProducts = withSharedGroupFiles(products.filter(p => getProductGroupKey(p) === groupKey));

    setIntegratedDownloadingId(productId);
    console.log('[통합다운] 시작', { productId, groupCount: groupProducts.length });
    try {
      // 폴더 접근 권한을 클릭 직후 가장 먼저 요청한다. showDirectoryPicker/showSaveFilePicker는
      // "user activation"이 있어야 동작하는데, 라벨 캡처·zip 압축·엑셀 생성처럼 시간이 걸리는
      // 비동기 작업을 먼저 거치면 그 활성 상태가 소멸해 조용히 실패(버튼 클릭해도 무반응)한다.
      // 저장할 때마다 폴더를 직접 고를 수 있게 매번 선택창을 띄운다(지난번 폴더에서 시작한다).
      // 아래 saveFilesInProductFolder가 다시 getRootDirectory를 부를 때는 여기서 고른 폴더가
      // 캐시에 남아 있어 창이 두 번 뜨지 않는다.
      const rootDir = await getRootDirectory({ forcePicker: true });
      console.log('[통합다운] getRootDirectory 완료', { rootDir: rootDir ? rootDir.name : null });
      // 폴더 선택창을 띄울 수 있는 브라우저인데 폴더가 안 잡혔다면 사용자가 창을 닫은 것이므로
      // 여기서 조용히 끝낸다(취소했는데 zip이 다운로드 폴더로 떨어지면 더 헷갈린다).
      if (!rootDir && isDirectoryPickerSupported()) {
        console.log('[통합다운] 폴더 선택 취소, 종료');
        return;
      }

      const files: { name: string; blob: Blob }[] = [];
      // 저장이 끝난 뒤 "로켓에 제안할까요?"에서 서플라이어허브로 넘길 파일들. 등록 화면의
      // 01(견적서 엑셀)/02(이미지 zip)/03(제품 필수 표시사항 = 라벨)에 그대로 대응한다.
      // 견적서 템플릿을 고르지 않았거나 생성에 실패하면 quoteFile이 null로 남고, 그때는
      // 제안 여부를 묻지 않는다(견적서 없이는 등록이 시작되지 않으므로).
      let quoteFile: { name: string; blob: Blob } | null = null;
      let imagesZipFile: { name: string; blob: Blob } | null = null;
      const labelFiles: { name: string; blob: Blob }[] = [];

      // 라벨: 옵션마다 하나씩 순서대로 생성한다(캡처가 숨은 DOM 노드 하나를 재사용하므로 동시에
      // 여러 개를 캡처할 수 없어 순차적으로 처리).
      for (const p of groupProducts) {
        const labelImageDataUrl = await captureLabelImage(p);
        if (labelImageDataUrl) {
          const labelBlob = await (await fetch(labelImageDataUrl)).blob();
          const labelFile = { name: p.labelFile || `${p.productName || '상품'}_라벨.png`, blob: labelBlob };
          labelFiles.push(labelFile);
          files.push(labelFile);
        }
      }
      console.log('[통합다운] 라벨 캡처 완료', { fileCount: files.length });

      // 이미지: 대표이미지는 옵션마다, 상세이미지는 그룹이 공유하는 한 장만 함께 압축한다.
      const imageFiles: { name: string; blob: Blob }[] = [];
      for (const p of groupProducts) {
        if (p.thumbnailDataUrl) {
          imageFiles.push({ name: p.thumbnailFile || `${p.productName || '대표'}.png`, blob: await (await fetch(p.thumbnailDataUrl)).blob() });
        }
      }
      // 상세이미지는 길면 여러 장으로 잘려 저장돼 있다(detailDataUrls). 예전에 한 장으로 저장한
      // 상품은 detailDataUrl만 갖고 있으므로 그것도 그대로 받아준다.
      const detailDataUrls = product.detailDataUrls?.length ? product.detailDataUrls
        : product.detailDataUrl ? [product.detailDataUrl] : [];
      if (detailDataUrls.length > 0) {
        const detailNames = detailSliceFileNames(product.detailFile || '상세.png', detailDataUrls);
        for (const [idx, url] of detailDataUrls.entries()) {
          imageFiles.push({ name: detailNames[idx], blob: await (await fetch(url)).blob() });
        }
      }
      if (imageFiles.length > 0) {
        const zipBlob = await buildZipBlob(imageFiles);
        imagesZipFile = { name: `${product.productName || '상품'}_이미지.zip`, blob: zipBlob };
        files.push(imagesZipFile);
      }
      console.log('[통합다운] 이미지 zip 완료', { imageFileCount: imageFiles.length });

      if (product.quoteTemplateId) {
        const registration = quoteTemplateRegistrations.find(r => r.id === product.quoteTemplateId);
        if (registration) {
          try {
            const template = getQuoteTemplates(quoteFixedValues)[0];
            if (template) {
              const arrayBuffer = dataUrlToArrayBuffer(registration.fileDataUrl);
              const buffer = await fillQuoteWorkbook(arrayBuffer, template, groupProducts);
              const quoteBlob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
              quoteFile = {
                name: `${product.productName || '상품'}_견적서_${new Date().toISOString().slice(0, 10)}.xlsx`,
                blob: quoteBlob,
              };
              files.push(quoteFile);
            }
          } catch (error) {
            console.error('견적서 생성 실패 (통합다운):', error);
          }
        }
      }
      console.log('[통합다운] 견적서 단계 완료', { totalFileCount: files.length });

      if (files.length === 0) {
        console.log('[통합다운] 저장할 파일 없음, 종료');
        alert('다운로드할 파일이 없습니다. (라벨/이미지/견적서 중 준비된 항목이 없습니다)');
        return;
      }

      await saveFilesInProductFolder(productNameFolderName(product), files);
      console.log('[통합다운] saveFilesInProductFolder 완료');
      // 폴더 접근 권한이 이미 있으면 저장이 다이얼로그 없이 조용히 끝나서 사용자 눈에는 버튼이
      // 반응하지 않은 것처럼 보일 수 있다. 잠깐 체크 아이콘으로 바꿔 완료됐다는 걸 알려준다.
      setIntegratedDownloadDoneId(productId);
      setTimeout(() => setIntegratedDownloadDoneId(prev => (prev === productId ? null : prev)), 1500);
      // 04 단계 체크는 잠깐이 아니라 계속 남아 있어야 "이 상품은 끝났다"를 알 수 있다.
      // 파일만 받은 경우에는 제안을 한 게 아니라서 이 표시를 남기지 않는다.
      if (!filesOnly) {
        const doneAt = Date.now();
        setProducts(prev => prev.map(p => (
          getProductGroupKey(p) === groupKey ? { ...p, integratedDownloadedAt: doneAt } : p
        )));
      }

      // 파일만 받으러 온 경우에는 여기서 끝낸다.
      if (filesOnly) return;

      // 확인창은 하나만 띄운다. 견적서가 있으면 "제안 + 상품목록 저장"을 한 번에 묻고,
      // 견적서가 없어 제안할 수 없을 때만 상품목록 저장을 따로 묻는다.
      const archiveGroup = () => {
        if (!archiveProducts(groupProducts)) return;
        setIntegratedDownloadArchiveDoneId(productId);
        setTimeout(() => setIntegratedDownloadArchiveDoneId(prev => (prev === productId ? null : prev)), 1500);
      };

      if (!quoteFile) {
        if (window.confirm('상품목록에 저장할까요?')) archiveGroup();
      } else if (window.confirm('로켓에 제안하고 상품목록에도 저장할까요?\n서플라이어허브 대량 상품 등록 화면을 열고 견적서·이미지·라벨을 첨부한 뒤 파일 검증까지 진행합니다.')) {
        archiveGroup();
        const result = await sendProposalToSupplierHub({
          productName: product.productName,
          quote: quoteFile,
          imagesZip: imagesZipFile,
          labels: labelFiles,
        });
        console.log('[통합다운] 로켓 제안 전달 결과', result);
        if (result.noExtension) {
          alert('크롬 확장(1688 상품 캡처 → 로켓)이 필요합니다.\n확장을 설치·새로고침한 뒤 다시 시도해주세요.');
        } else if (!result.ok) {
          alert(`서플라이어허브로 파일을 넘기지 못했습니다.\n${result.error || '알 수 없는 오류'}`);
        }
      }
    } catch (error) {
      console.error('[통합다운] 통합 다운로드 실패:', error);
      // 어디서 멈췄는지 알 수 있게 실제 오류 내용을 함께 보여준다(예: 폴더 권한, 라벨 캡처 실패).
      alert(`통합 다운로드 중 오류가 발생했습니다.\n${(error as any)?.name || ''} ${(error as any)?.message || error}`);
    } finally {
      console.log('[통합다운] 종료(finally)');
      setIntegratedDownloadingId(null);
    }
  }, [products, quoteTemplateRegistrations, quoteFixedValues, integratedDownloadingId, captureLabelImage, archiveProducts]);

  const handleImportProductQuote = useCallback(async (productId: string, file: File) => {
    setImportingProductQuoteId(productId);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(arrayBuffer);

      const template = getQuoteTemplates(quoteFixedValues)[0];
      if (!template) {
        throw new Error('사용 가능한 견적서 양식이 없습니다.');
      }

      const product = products.find(p => p.id === productId);
      const customFieldNames = Object.keys(product?.customFields || {});
      const extracted = parseQuoteWorkbookToProduct(workbook, template, customFieldNames);

      if (Object.keys(extracted).length === 0) {
        alert('파일에서 추출할 수 있는 값을 찾지 못했습니다. 이 상품에서 생성한 견적서 파일이 맞는지 확인해주세요.');
        return;
      }

      setProducts(prev => prev.map(p => {
        if (p.id !== productId) return p;
        const { customFields, ...rest } = extracted;
        return {
          ...p,
          ...rest,
          ...(customFields ? { customFields: { ...p.customFields, ...customFields } } : {}),
        };
      }));
    } catch (error) {
      console.error("Failed to import product quote:", error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      alert(`견적서 파일에서 값을 불러오지 못했습니다: ${errorMessage}`);
    } finally {
      setImportingProductQuoteId(null);
    }
  }, [products, quoteFixedValues]);

  const handleToggle1688AiTranslation = useCallback(() => {
    setUse1688AiTranslation(prev => {
      const next = !prev;
      localStorage.setItem('use1688AiTranslation', next ? '1' : '0');
      return next;
    });
  }, []);

  // 1688 캡처 확장프로그램이 클립보드에 복사해둔 JSON을 읽어와 상품 필드에 채워 넣습니다.
  // 옵션(variants)이 여러 개면 그 개수만큼 상품행을 복제해서, 공통 필드(URL/SKU/중량/상품명/
  // 제조사/검색어)는 모든 행에 동일하게, 옵션별 원가/사이즈/노출속성만 행마다 다르게 채웁니다.
  // AI(Gemini) 호출은 옵션이 몇 개든 딱 1번만 발생합니다.
  // 클립보드로 붙여넣을 때(02 복붙)와, 확장이 상세페이지 에디터를 열면서 값을 함께 보내줄 때
  // 둘 다 같은 처리를 쓰도록 payload를 받는 부분을 따로 뺐다.
  const applyImportPayload = useCallback(async (productId: string, payload: any) => {
    const product = products.find(p => p.id === productId);
    if (!product) return;

    // 구버전 확장프로그램은 옵션 배열 없이 colorRaw/priceCny/sizeCm을 최상위에 그대로 보낸다.
    // 그 경우 옵션 1개짜리 배열로 취급해서 아래 로직을 그대로 재사용한다.
    // costPriceKrw/supplyPriceKrw/sellingPriceKrw/marginKrw는 확장프로그램의 "1688 캡처" 창에서
    // 수익 계산기(환율/마진율)를 함께 채웠을 때만 온다. 있으면 priceCny×환율 대신 이 값을 그대로 쓴다.
    const variants: Array<{
      colorRaw?: string;
      priceCny?: number | null;
      sizeCm?: { width?: number | null; height?: number | null; depth?: number | null } | null;
      costPriceKrw?: number | null;
      supplyPriceKrw?: number | null;
      sellingPriceKrw?: number | null;
      marginKrw?: number | null;
      customFields?: Record<string, string>;
    }> =
      Array.isArray(payload.variants) && payload.variants.length > 0
        ? payload.variants
        : [{ colorRaw: payload.colorRaw || '', priceCny: typeof payload.priceCny === 'number' ? payload.priceCny : null, sizeCm: payload.sizeCm || null }];

    const savedRate = parseFloat(localStorage.getItem('cnyExchangeRate') || '');
    const exchangeRate = !isNaN(savedRate) && savedRate > 0 ? savedRate : 210;

    // 사이즈/색상/가격은 옵션마다 다를 수 있어 옵션별로 채운다. URL/SKU/재질/중량만 공통으로 채운다.
    const commonFields: Partial<Product> = {};
    if (payload.url) commonFields.url = String(payload.url);
    if (payload.sku) commonFields.sku = String(payload.sku);
    // 재질은 색상/사이즈처럼 상품에 내장된 고정 항목(product.material)이라, 상품등록 화면에
    // 항상 보이는 "소재" 칸에 바로 채워 넣는다(추가 항목으로 새로 생기는 게 아니라 기존 칸이 채워짐).
    if (payload.materialRaw) commonFields.material = String(payload.materialRaw).trim();
    // 확장에서 상세페이지 문구까지 같이 넘어오면 상품에 실어둔다(상세페이지 에디터가 꺼내 쓴다).
    if (payload.detailCopyText) commonFields.detailCopyText = String(payload.detailCopyText);
    if (payload.sellingPoints) commonFields.detailSellingPoints = String(payload.sellingPoints);
    if (typeof payload.weightG === 'number' && payload.weightG > 0) {
      commonFields.weight = String(payload.weightG);
    }

    expandProductGroup(productId);

    // 옵션이 여러 개면 현재 행 바로 뒤에 (옵션 개수 - 1)개를 복제해서 옵션 개수만큼 상품행을 만든다.
    const targetIds = [productId, ...variants.slice(1).map(() => generateId())];
    if (variants.length > 1) {
      setProducts(prev => {
        const idx = prev.findIndex(p => p.id === productId);
        if (idx === -1) return prev;
        const clones = targetIds.slice(1).map(id => ({ ...prev[idx], id, barcode: generateBarcodeNumber() }));
        const next = [...prev];
        next.splice(idx + 1, 0, ...clones);
        return next;
      });
    }

    setProducts(prev => prev.map(p => {
      const variantIndex = targetIds.indexOf(p.id);
      if (variantIndex === -1) return p;
      const variant = variants[variantIndex];
      const perVariantFields: Partial<Product> = {};
      if (typeof variant.priceCny === 'number' && variant.priceCny > 0) {
        perVariantFields.costPrice = String(Math.round(variant.priceCny * exchangeRate));
      }
      if (typeof variant.costPriceKrw === 'number' && variant.costPriceKrw > 0) {
        perVariantFields.costPrice = String(Math.round(variant.costPriceKrw));
      }
      if (typeof variant.supplyPriceKrw === 'number' && variant.supplyPriceKrw > 0) {
        perVariantFields.supplyPrice = String(Math.round(variant.supplyPriceKrw));
      }
      if (typeof variant.sellingPriceKrw === 'number' && variant.sellingPriceKrw > 0) {
        perVariantFields.sellingPrice = String(Math.round(variant.sellingPriceKrw));
      }
      if (typeof variant.marginKrw === 'number') {
        perVariantFields.margin = String(Math.round(variant.marginKrw));
      }
      if (variant.sizeCm) {
        if (typeof variant.sizeCm.width === 'number') perVariantFields.sizeWidth = String(variant.sizeCm.width);
        if (typeof variant.sizeCm.height === 'number') perVariantFields.sizeHeight = String(variant.sizeCm.height);
        if (typeof variant.sizeCm.depth === 'number') perVariantFields.sizeDepth = String(variant.sizeCm.depth);
      }
      // 옵션이 여러 개면(위에서 복제한 경우) 원본 행의 파일명을 그대로 물려받아 전부 같은 번호가
      // 되어 있으므로, 옵션 순서(1번=001, 2번=002...)에 맞춰 새로 매긴다. 옵션이 1개뿐이면 원래
      // 있던 파일명을 그대로 둔다.
      const fileNames = variants.length > 1 ? numberedFileNames(variantIndex + 1) : {};
      return { ...p, ...commonFields, ...perVariantFields, ...fileNames };
    }));

    // "노출속성"(옵션값)을 어느 항목에 채울지는 이 상품에 연결된 견적서 카테고리 설정을 따른다.
    // 색상이면 내장 color 필드에, 그 외에는 등록된 추가 항목(customFields)에 채운다.
    const registration = quoteTemplateRegistrations.find(r => r.id === product.quoteTemplateId);
    const optionFieldName = registration?.optionFieldName || OPTION_FIELD_COLOR;

    // 상품명/옵션명(색상)은 확장프로그램에서 이미 직접 입력해서 넘어오는 값이라 AI 여부와 무관하게
    // 항상 원문 그대로 채운다(제조사 번역이 실패해도 이 값들은 반영되어야 하므로 AI 호출과 분리).
    setProducts(prev => prev.map(p => {
      const variantIndex = targetIds.indexOf(p.id);
      if (variantIndex === -1) return p;
      const variant = variants[variantIndex];
      const optionValue = variant.colorRaw || '';
      const next: Product = {
        ...p,
        ...(payload.titleRaw ? { productName: String(payload.titleRaw) } : {}),
        ...(!use1688AiTranslation && payload.manufacturerRaw ? { manufacturer: String(payload.manufacturerRaw) } : {}),
      };
      if (optionFieldName === OPTION_FIELD_COLOR) {
        next.color = optionValue;
      } else if (optionValue) {
        next.customFields = { ...p.customFields, [optionFieldName]: optionValue };
      }
      // 1688 창에서 옵션 오른쪽에 적은 견적서 필수 항목(높이 등).
      if (variant.customFields) next.customFields = { ...next.customFields, ...variant.customFields };
      return next;
    }));

    // 1688 창에서 ★로 지정한 대표이미지를 옵션마다 넣는다. 옵션 순서대로 상품 행을 만들었으므로
    // mainForIndex가 곧 그 행의 자리다(옵션이 하나뿐이면 0번).
    if (Array.isArray(payload.images)) {
      payload.images.forEach((image: any) => {
        if (!image || typeof image.dataUrl !== 'string' || typeof image.mainForIndex !== 'number') return;
        const targetId = targetIds[image.mainForIndex];
        if (targetId) handleProductChange(targetId, 'thumbnailDataUrl', image.dataUrl);
      });
    }

    // 1688 창에서 견적서까지 찾아뒀으면 그 상품에 등록한다(파일은 확장 저장소에 있다).
    if (payload.categoryQuote) await applyPendingCategoryQuote(productId, payload.categoryQuote);

    // AI 번역을 꺼둔 경우, 여기서 끝(제조사는 위에서 이미 원문 그대로 채웠고 검색어는 비워둔다).
    if (!use1688AiTranslation) return;

    setImporting1688ProductIds(prev => new Set([...prev, ...targetIds]));
    try {
      // 제조사/검색어는 옵션과 무관한 공통 값이라 딱 1번만 호출해서 모든 행에 동일하게 적용한다
      // (옵션마다 따로 호출하면 AI 응답이 매번 조금씩 달라져 행마다 값이 어긋난다).
      const aiFields = await generateProductImportFields(
        payload.titleRaw || '',
        payload.manufacturerRaw || '',
        variants.map(v => v.colorRaw || ''),
        product.category
      );
      setProducts(prev => prev.map(p => {
        const variantIndex = targetIds.indexOf(p.id);
        if (variantIndex === -1) return p;
        return {
          ...p,
          ...(aiFields.manufacturerEn ? { manufacturer: withCoLtdSuffix(aiFields.manufacturerEn) } : {}),
          ...(aiFields.keywords ? { searchKeyword: aiFields.keywords } : {}),
        };
      }));
    } catch (error) {
      console.error('Failed to generate product import fields:', error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      alert(`제조사 번역/검색어 생성에 실패했습니다: ${errorMessage}\n(URL/원가/사이즈/중량/상품명/옵션명은 이미 반영되었습니다)`);
    } finally {
      setImporting1688ProductIds(prev => {
        const next = new Set(prev);
        targetIds.forEach(id => next.delete(id));
        return next;
      });
    }
  }, [products, quoteTemplateRegistrations, use1688AiTranslation, expandProductGroup, applyPendingCategoryQuote, handleProductChange]);

  applyImportPayloadRef.current = applyImportPayload;

  const handleImportFrom1688 = useCallback(async (productId: string) => {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      alert('이 브라우저 탭에서는 클립보드 읽기를 사용할 수 없습니다.\n주소창의 URL이 http://localhost:3000 또는 https://로 시작하는지 확인해주세요. (192.168.x.x 같은 일반 HTTP 주소에서는 보안 정책상 클립보드 API가 동작하지 않습니다.)');
      return;
    }

    let payload: any;
    try {
      payload = JSON.parse(await navigator.clipboard.readText());
    } catch (error) {
      alert('클립보드에서 1688 데이터를 찾지 못했습니다. 1688 상품 페이지에서 캡처 확장프로그램 버튼을 먼저 눌러주세요.');
      return;
    }
    if (!payload || payload.source !== '1688-import') {
      alert('클립보드 내용이 1688 캡처 데이터 형식이 아닙니다. 1688 페이지에서 캡처 버튼을 먼저 눌러주세요.');
      return;
    }
    await applyImportPayload(productId, payload);
  }, [applyImportPayload]);

  // 확장프로그램의 수익 계산기 팝업이 클립보드에 복사해둔 JSON을 읽어와 해당 상품행의
  // 원가/공급가/판매가/마진 필드에 그대로 채워 넣습니다(앱 내 계산기의 "저장하고 적용하기"와 동일).
  const handleImportMarginFromClipboard = useCallback(async (productId: string) => {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      alert('이 브라우저 탭에서는 클립보드 읽기를 사용할 수 없습니다.\n주소창의 URL이 http://localhost:3000 또는 https://로 시작하는지 확인해주세요. (192.168.x.x 같은 일반 HTTP 주소에서는 보안 정책상 클립보드 API가 동작하지 않습니다.)');
      return;
    }

    let payload: any;
    try {
      const clipboardText = await navigator.clipboard.readText();
      payload = JSON.parse(clipboardText);
    } catch (error) {
      alert('클립보드에서 수익 계산기 데이터를 찾지 못했습니다. 확장프로그램 팝업에서 복사하기를 먼저 눌러주세요.');
      return;
    }

    if (!payload || payload.source !== 'margin-calc') {
      alert('클립보드 내용이 수익 계산기 데이터 형식이 아닙니다. 확장프로그램 팝업에서 복사하기를 먼저 눌러주세요.');
      return;
    }

    setProducts(prev => prev.map(p => p.id === productId ? {
      ...p,
      costPrice: String(payload.costPrice ?? p.costPrice),
      supplyPrice: String(payload.supplyPrice ?? p.supplyPrice),
      sellingPrice: String(payload.sellingPrice ?? p.sellingPrice),
      margin: String(payload.margin ?? p.margin),
    } : p));
  }, []);

  const openMemoModal = useCallback((product: Product) => {
    setMemoModalState({ isOpen: true, product });
  }, []);

  const closeMemoModal = useCallback(() => {
    setMemoModalState({ isOpen: false, product: null });
  }, []);

  const handleSaveMemo = useCallback((memo: string) => {
    if (!memoModalState.product) return;
    handleProductChange(memoModalState.product.id, 'memo', memo);
  }, [memoModalState.product, handleProductChange]);

  // Image Editor Handlers
  const openImageEditor = useCallback((product: Product) => {
    setImageEditorState({ isOpen: true, product });
  }, []);

  const closeImageEditor = useCallback(() => {
    setImageEditorState({ isOpen: false, product: null });
  }, []);

  const handleSaveFromImageEditor = useCallback((field: 'thumbnailDataUrl' | 'detailDataUrl', dataUrl: string) => {
    if (imageEditorState.product) {
      handleProductChange(imageEditorState.product.id, field, dataUrl);
      // 상세이미지를 한 장으로 갈아끼웠으니, 잘려 있던 나머지 장은 더 이상 이 이미지와 짝이 아니다.
      if (field === 'detailDataUrl') {
        const editedId = imageEditorState.product.id;
        setProducts(prev => prev.map(p => (p.id === editedId ? { ...p, detailDataUrls: undefined } : p)));
      }
      alert('편집한 이미지로 교체되었습니다.');
    }
    closeImageEditor();
  }, [imageEditorState.product, handleProductChange, closeImageEditor]);

  // Detail Page Builder Handlers
  const openDetailPageBuilder = useCallback((product: Product) => {
    setDetailPageBuilderState({ isOpen: true, product, standalone: false });
    setActiveMenu('detail');
  }, []);

  // 앱 어디서든 발주번호를 누르면 클립보드에 복사한다.
  useEffect(() => installOrderNoCopy(), []);

  // 메뉴는 주소창 해시에 남겨서 새로고침·뒤로가기에도 같은 메뉴가 열리게 한다.
  useEffect(() => {
    if (window.location.hash !== `#/${activeMenu}`) window.location.hash = `/${activeMenu}`;
  }, [activeMenu]);
  useEffect(() => {
    // 모르는 메뉴 주소면 로켓제안서로 보내지 않고 지금 메뉴에 그대로 둔다(새 메뉴를 막 추가했을 때 등).
    const onHashChange = () => {
      const id = window.location.hash.replace(/^#\/?/, '');
      if (isAppMenuId(id)) setActiveMenu(id);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0'); } catch { /* 저장 못 해도 동작엔 지장 없음 */ }
      return next;
    });
  }, []);

  // 1688 확장의 "상페 에디터" 버튼은 이 앱을 ?openDetail=1 로 열어준다. 확장에서는 상세페이지를
  // 먼저 만들고 그다음에 값을 복사해 붙여넣는 순서라, 여기서 새 상품 행을 하나 만들어 그 행의
  // 에디터를 연다. 그러면 나중에 그 행에 01 복붙을 해도 상세페이지가 그대로 남는다.
  // (마지막 상품을 열면 이전 상품의 상세페이지를 덮어쓰게 된다.)
  // AI 문구 설정(지시문·섹션 개수)은 앱과 확장이 함께 쓴다. 확장을 새로 깔거나 다시 로드하면
  // 저장해둔 값이 사라지므로, 앱이 뜰 때 한 번 다시 보내준다(브리지가 붙을 시간을 조금 준다).
  useEffect(() => {
    const timer = window.setTimeout(() => pushCopySettingsToExtension(loadCopySettings()), 500);
    return () => window.clearTimeout(timer);
  }, []);

  const openedFromUrlRef = useRef(false);
  useEffect(() => {
    if (openedFromUrlRef.current) return;
    if (new URLSearchParams(window.location.search).get('openDetail') !== '1') return;
    openedFromUrlRef.current = true;

    // 확장이 값 확인 창에 입력해둔 값을 통째로 보내준다(app-bridge.js 경유). 새 행을 만들고
    // 복붙과 똑같이 채운 뒤 그 행의 에디터를 연다 — 앱에서 다시 붙여넣지 않아도 되게.
    const openBlank = () => {
      setProducts(prev => {
        const last = prev[prev.length - 1];
        const isEmpty = last && !last.productName && !last.url;
        // 새 행은 자기 자신만의 옵션 그룹이므로 1번(001s.png/001.png/001L.png)으로 시작한다.
        // 번호 없이 만들면 파일명이 빈 채로 남아 견적서 등록에서 걸린다(handleAddProduct와 동일).
        const target = isEmpty ? last : createNewProduct(1);
        setDetailPageBuilderState({ isOpen: true, product: target, standalone: false });
        setAwaitingUrlDetail(false);
        return isEmpty ? prev : [...prev, target];
      });
    };

    let handled = false;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'rocket-proposal-extension' || data.type !== 'DETAIL_COPY') return;
      if (handled) return;
      handled = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);

      const payload = data.payload;
      console.log('[상페에디터] 확장에서 받은 값', payload);
      if (!payload || payload.source !== '1688-import') {
        openBlank();
        return;
      }

      // 빈 행을 하나 만들고, 그 행에 확장 값을 채운 뒤 에디터를 연다.
      // 값 채우기(applyImportPayload)는 그 행이 실제로 목록에 들어간 뒤에야 동작하므로
      // (안에서 products에서 상품을 찾는다), 여기서는 예약만 하고 아래 effect가 실행한다.
      setProducts(prev => {
        // 앱을 처음 열면 빈 행이 하나 있다. 그 행을 두고 새로 만들면 빈 1번 + 값이 든 2번이
        // 되므로, 비어 있으면 그 행을 그대로 쓴다.
        const last = prev[prev.length - 1];
        const reusable = last && !last.productName && !last.url;
        const target = reusable ? last : createNewProduct(1);
        setPendingDetailImport({ productId: target.id, payload });
        return reusable ? prev : [...prev, target];
      });
    };
    window.addEventListener('message', onMessage);

    // 확장에게 "보내둔 값 있으면 지금 달라"고 요청한다. 먼저 받겠다고 붙여둔 뒤에 물어야
    // 브리지가 보낸 답을 놓치지 않는다. 브리지가 늦게 붙는 경우가 있어 몇 번 더 물어본다.
    const ask = () => window.postMessage({ source: 'rocket-proposal-app', type: 'REQUEST_DETAIL_COPY' }, window.location.origin);
    ask();
    const retries = [200, 600, 1200].map(ms => window.setTimeout(() => { if (!handled) ask(); }, ms));

    // 확장이 없으면 그냥 빈 상품으로 연다.
    const timer = window.setTimeout(() => {
      retries.forEach(window.clearTimeout);
      if (handled) return;
      handled = true;
      window.removeEventListener('message', onMessage);
      openBlank();
    }, 1500);
  }, []);

  // 새 행이 목록에 들어오면 확장 값을 채우고, 다 채워진 그 행으로 에디터를 연다.
  useEffect(() => {
    if (!pendingDetailImport) return;
    const { productId, payload } = pendingDetailImport;
    if (!products.some(p => p.id === productId)) return;
    setPendingDetailImport(null);

    const openEditor = () => {
      // 값이 채워진 최신 상품으로 열어야 문구·상품명이 에디터에 반영된다.
      setProducts(current => {
        const filled = current.find(p => p.id === productId);
        if (filled) setDetailPageBuilderState({ isOpen: true, product: filled, standalone: false });
        setAwaitingUrlDetail(false);
        return current;
      });
    };

    // 사진은 상품 값과 달리 에디터로 바로 넘긴다(아래 importedPhotos prop).
    const images: any[] = Array.isArray(payload.images) ? payload.images : [];
    const photos: string[] = images.map(image => image && image.dataUrl).filter((url: any) => typeof url === 'string');
    if (photos.length > 0) setImportedDetailPhotos(photos);


    const run = applyImportPayloadRef.current;
    if (!run) {
      openEditor();
      return;
    }
    run(productId, payload).then(openEditor, openEditor);
  }, [pendingDetailImport, products]);

  // 제안서와 상관없는 제품의 상세페이지도 만들 수 있게, 상품 목록에 행을 추가하지 않고 빈 임시
  // 상품으로 빌더만 연다. 번호를 주지 않아 파일명(001.png 등)도 비워두므로, 저장 파일명은
  // 입력한 제품명을 따라간다(handleSaveFromDetailPageBuilder 참고).
  //
  // 임시 상품이지만 id는 매번 새로 만들지 않고 고정해서 쓴다. 빌더는 id가 바뀌면 "다른 상품을
  // 열었다"고 보고 화면을 비우는데, 그러면 닫았다 다시 열 때마다 작업이 날아간다.
  //
  // 카테고리 탭마다 id를 달리 줘서(draftIdForCategory) 작업 내용이 탭별로 따로 저장된다.
  const openStandaloneDetailPageBuilder = useCallback((categoryId: string) => {
    setDetailPageBuilderState({
      isOpen: true,
      product: { ...createNewProduct(), id: draftIdForCategory(categoryId) },
      standalone: true,
    });
  }, []);

  const selectDetailCategory = useCallback((id: string) => {
    setActiveDetailCategoryId(id);
    saveActiveCategoryId(id);
    openStandaloneDetailPageBuilder(id);
  }, [openStandaloneDetailPageBuilder]);

  // 새 카테고리는 김치 틀이나 초록(체크포인트형) 틀 중 하나로 시작한다(빈 작업이면 에디터가
  // 그 틀의 기본 섹션을 깔아준다).
  const addDetailCategory = useCallback(() => {
    const name = window.prompt('새 카테고리 이름을 입력하세요 (예: 반찬, 젓갈)')?.trim();
    if (!name) return;
    if (detailCategories.some(c => c.name === name)) {
      alert(`"${name}" 카테고리가 이미 있습니다.`);
      return;
    }
    const pick = window.prompt('어떤 틀로 시작할까요? (1번 / 2번)', '2')?.trim();
    if (pick === undefined) return;
    const template: DetailCategory['template'] = pick === '1' ? 'kimchi' : 'green';
    const category: DetailCategory = { id: generateId(), name, template };
    const next = [...detailCategories, category];
    setDetailCategories(next);
    saveDetailCategories(next);
    selectDetailCategory(category.id);
  }, [detailCategories, selectDetailCategory]);

  // 지금 카테고리 안의 상페들. 상페마다 틀·저장본이 따로다(draftIdForPage).
  const activeDetailCategory = detailCategories.find(c => c.id === activeDetailCategoryId);
  const activeDetailPages = getCategoryPages(activeDetailCategory);
  const activeDetailPage = getActivePage(activeDetailCategory);
  const activeDetailTemplate = activeDetailPage.template ?? 'kimchi';

  // 지금 카테고리의 상페 목록·선택을 바꿔 저장한다.
  const updateActiveCategoryPages = useCallback((pages: DetailPage[], activePageId: string) => {
    const next = detailCategories.map(c => (c.id === activeDetailCategoryId ? { ...c, pages, activePageId } : c));
    setDetailCategories(next);
    saveDetailCategories(next);
  }, [detailCategories, activeDetailCategoryId]);

  // 지금 상페의 틀을 바꾼다. 작업은 틀마다 따로 저장되므로 바꿔 봐도 원래 틀의
  // 문구·사진은 그대로 남고, 다시 돌아오면 되살아난다.
  const changeDetailCategoryTemplate = useCallback((template: 'kimchi' | 'green') => {
    updateActiveCategoryPages(activeDetailPages.map(p => (p.id === activeDetailPage.id ? { ...p, template } : p)), activeDetailPage.id);
  }, [updateActiveCategoryPages, activeDetailPages, activeDetailPage.id]);

  const selectDetailPage = useCallback((pageId: string) => {
    updateActiveCategoryPages(activeDetailPages, pageId);
  }, [updateActiveCategoryPages, activeDetailPages]);

  // 새 상페는 지금 보던 상페와 같은 틀로, 빈 채로 시작한다.
  const addDetailPage = useCallback(() => {
    const name = window.prompt('새 상페 이름 (예: 배추김치, 깍두기)', `상페 ${activeDetailPages.length + 1}`)?.trim();
    if (!name) return;
    const page: DetailPage = { id: generateId(), name, template: activeDetailPage.template };
    updateActiveCategoryPages([...activeDetailPages, page], page.id);
  }, [updateActiveCategoryPages, activeDetailPages, activeDetailPage.template]);

  const renameDetailPage = useCallback((pageId: string) => {
    const page = activeDetailPages.find(p => p.id === pageId);
    const name = window.prompt('상페 이름', page?.name)?.trim();
    if (!page || !name) return;
    updateActiveCategoryPages(activeDetailPages.map(p => (p.id === pageId ? { ...p, name } : p)), activeDetailPage.id);
  }, [updateActiveCategoryPages, activeDetailPages, activeDetailPage.id]);

  // 상페를 다른 카테고리로 옮긴다. 저장 이름이 카테고리에 묶여 있어서(draftIdForPage) 저장본을
  // 새 이름으로 복사하고 옛 것을 지운다. 열린 에디터가 닫히면서 옛 이름에 다시 저장하지 않도록,
  // 먼저 에디터를 내려(마지막 저장까지 끝나길 잠깐 기다린 뒤) 옮기고 다시 띄운다.
  const [movingDetailPage, setMovingDetailPage] = useState(false);
  const moveDetailPage = useCallback(async (pageId: string) => {
    const page = activeDetailPages.find(p => p.id === pageId);
    const targets = detailCategories.filter(c => c.id !== activeDetailCategoryId);
    if (!page) return;
    if (targets.length === 0) {
      alert('옮길 다른 카테고리가 없습니다. 카테고리를 먼저 추가하세요.');
      return;
    }
    const pick = window.prompt(
      `"${page.name}"을(를) 어느 카테고리로 옮길까요? 번호를 입력하세요.\n\n${targets.map((c, i) => `${i + 1}. ${c.name}`).join('\n')}`,
      '1',
    )?.trim();
    if (!pick) return;
    const target = targets[Number(pick) - 1];
    if (!target) {
      alert('번호를 다시 확인해 주세요.');
      return;
    }
    const fromCategoryId = activeDetailCategoryId;
    const newPage: DetailPage = { ...page, id: generateId() };
    setMovingDetailPage(true);
    try {
      await new Promise(resolve => window.setTimeout(resolve, 600));
      // 이 상페의 공통 안내 문구도 함께 옮긴다.
      moveCommonPageText(commonPageKey(fromCategoryId, pageId), commonPageKey(target.id, newPage.id));
      for (const template of ['kimchi', 'green'] as const) {
        const oldId = draftIdForPage(fromCategoryId, pageId, template);
        const newId = draftIdForPage(target.id, newPage.id, template);
        const saved = await loadDetailPageDraft<unknown>(oldId);
        if (saved && !(await saveDetailPageDraft(newId, saved.data))) {
          alert('옮기다가 저장에 실패했어요. 원래 자리에 그대로 두었습니다.');
          await deleteDetailPageDraft(newId);
          return;
        }
        // 중간저장도 함께 옮긴다.
        for (const snap of await listDetailPageDrafts<unknown>(`snapshot:${oldId}:`)) {
          const stamp = snap.id.slice(snap.id.lastIndexOf(':') + 1);
          if (await saveDetailPageDraft(`snapshot:${newId}:${stamp}`, snap.data)) await deleteDetailPageDraft(snap.id);
        }
        if (saved) await deleteDetailPageDraft(oldId);
      }
      const latest = loadDetailCategories();
      const next = latest.map(c => {
        if (c.id === fromCategoryId) {
          const pages = getCategoryPages(c).filter(p => p.id !== pageId);
          // 마지막 상페를 옮겼으면 빈 '상페 1'로 돌아간다.
          return pages.length > 0
            ? { ...c, pages, activePageId: c.activePageId === pageId ? pages[0].id : c.activePageId }
            : { ...c, pages: undefined, activePageId: undefined };
        }
        if (c.id === target.id) return { ...c, pages: [...getCategoryPages(c), newPage], activePageId: newPage.id };
        return c;
      });
      setDetailCategories(next);
      saveDetailCategories(next);
      selectDetailCategory(target.id);
    } finally {
      setMovingDetailPage(false);
    }
  }, [activeDetailPages, detailCategories, activeDetailCategoryId, selectDetailCategory]);

  // 상페를 그대로 복사해 바로 옆에 새 상페로 만든다(1번·2번 틀 작업본과 공통 안내 문구까지). 중간저장은 복사하지 않는다.
  // 열린 에디터가 마지막 내용까지 저장하도록 먼저 내렸다가 복사하고 새 상페를 띄운다.
  const [copyingDetailPage, setCopyingDetailPage] = useState(false);
  const copyDetailPage = useCallback(async (pageId: string) => {
    const page = activeDetailPages.find(p => p.id === pageId);
    if (!page) return;
    const name = window.prompt('복사해서 만들 상페 이름', `${page.name} 복사`)?.trim();
    if (!name) return;
    const categoryId = activeDetailCategoryId;
    const newPage: DetailPage = { ...page, id: generateId(), name };
    setCopyingDetailPage(true);
    try {
      await new Promise(resolve => window.setTimeout(resolve, 600));
      for (const template of ['kimchi', 'green'] as const) {
        const saved = await loadDetailPageDraft<unknown>(draftIdForPage(categoryId, pageId, template));
        if (saved && !(await saveDetailPageDraft(draftIdForPage(categoryId, newPage.id, template), saved.data))) {
          alert('복사하다가 저장에 실패했어요. 원래 상페는 그대로예요.');
          return;
        }
      }
      copyCommonPageText(commonPageKey(categoryId, pageId), commonPageKey(categoryId, newPage.id));
      const latest = loadDetailCategories();
      const next = latest.map(c => {
        if (c.id !== categoryId) return c;
        const pages = getCategoryPages(c);
        const at = pages.findIndex(p => p.id === pageId);
        return { ...c, pages: [...pages.slice(0, at + 1), newPage, ...pages.slice(at + 1)], activePageId: newPage.id };
      });
      setDetailCategories(next);
      saveDetailCategories(next);
      selectDetailCategory(categoryId);
    } finally {
      setCopyingDetailPage(false);
    }
  }, [activeDetailPages, activeDetailCategoryId, selectDetailCategory]);

  const removeDetailPage = useCallback((pageId: string) => {
    const page = activeDetailPages.find(p => p.id === pageId);
    if (!page || activeDetailPages.length <= 1) return;
    if (!confirmThreeTimes(`"${page.name}" 상페를 삭제할까요?\n작업하던 내용도 함께 지워집니다.`)) return;
    const pages = activeDetailPages.filter(p => p.id !== pageId);
    updateActiveCategoryPages(pages, pageId === activeDetailPage.id ? pages[0].id : activeDetailPage.id);
    // 열린 채 지우면 닫히면서 다시 저장되므로 화면이 바뀐 뒤에 지운다.
    const categoryId = activeDetailCategoryId;
    window.setTimeout(() => {
      void deleteDetailPageDraft(draftIdForPage(categoryId, pageId, 'kimchi'));
      void deleteDetailPageDraft(draftIdForPage(categoryId, pageId, 'green'));
    }, 300);
  }, [updateActiveCategoryPages, activeDetailPages, activeDetailPage.id, activeDetailCategoryId]);

  const renameDetailCategory = useCallback((id: string) => {
    const category = detailCategories.find(c => c.id === id);
    const name = window.prompt('카테고리 이름', category?.name)?.trim();
    if (!category || !name || name === category.name) return;
    if (detailCategories.some(c => c.name === name)) {
      alert(`"${name}" 카테고리가 이미 있습니다.`);
      return;
    }
    const next = detailCategories.map(c => (c.id === id ? { ...c, name } : c));
    setDetailCategories(next);
    saveDetailCategories(next);
  }, [detailCategories]);

  const removeDetailCategory = useCallback((id: string) => {
    const category = detailCategories.find(c => c.id === id);
    if (!category || id === KIMCHI_CATEGORY_ID) return;
    if (!confirmThreeTimes(`"${category.name}" 카테고리를 삭제할까요?\n이 카테고리에서 작업하던 상세페이지도 함께 지워집니다.`)) return;
    const next = detailCategories.filter(c => c.id !== id);
    setDetailCategories(next);
    saveDetailCategories(next);
    // 지우는 탭이 열려 있으면 김치로 옮긴 뒤에 저장본을 지운다(열린 채 지우면 닫히면서 다시 저장된다).
    if (id === activeDetailCategoryId) selectDetailCategory(KIMCHI_CATEGORY_ID);
    window.setTimeout(() => {
      for (const page of getCategoryPages(category)) {
        void deleteDetailPageDraft(draftIdForPage(id, page.id, 'kimchi'));
        void deleteDetailPageDraft(draftIdForPage(id, page.id, 'green'));
      }
    }, 300);
  }, [detailCategories, activeDetailCategoryId, selectDetailCategory]);

  const closeDetailPageBuilder = useCallback(() => {
    setDetailPageBuilderState({ isOpen: false, product: null, standalone: false });
  }, []);

  // 에디터의 "로켓제안서로" 버튼. 독립 상세페이지는 id가 고정이라 닫아도 작업이 남는다.
  // 상품목록에서 열었으면 상품목록으로 돌아간다.
  const leaveDetailPageBuilder = useCallback(() => {
    const backToList = detailPageBuilderState.fromArchive;
    closeDetailPageBuilder();
    setActiveMenu('proposal');
    if (backToList) setCurrentView('productList');
  }, [closeDetailPageBuilder, detailPageBuilderState.fromArchive]);

  // 상품목록의 "상페 수정". 등록 이력에 남은 값으로 임시 상품을 만들어 상품 에디터를 연다.
  // id를 이력 id로 고정해서, 같은 상품을 다시 열면 이번 실행 중 하던 작업이 그대로 남는다.
  const openDetailPageFromArchive = useCallback((entry: ArchivedProduct) => {
    setDetailPageBuilderState({
      isOpen: true,
      product: {
        ...createNewProduct(),
        id: `archive-${entry.id}`,
        url: entry.url,
        productName: entry.productName,
        color: entry.color,
        thumbnailDataUrl: entry.thumbnailDataUrl,
      },
      standalone: false,
      fromArchive: true,
    });
    setActiveMenu('detail');
  }, []);

  // 상페작업 메뉴에 열린 상품이 없으면 독립 상세페이지를 연다.
  useEffect(() => {
    if (activeMenu !== 'detail' || detailPageBuilderState.isOpen || awaitingUrlDetail) return;
    openStandaloneDetailPageBuilder(activeDetailCategoryId);
  }, [activeMenu, detailPageBuilderState.isOpen, awaitingUrlDetail, openStandaloneDetailPageBuilder, activeDetailCategoryId]);

  // 같은 URL을 공유하는 옵션들(=하나의 상품 그룹)을 하나의 상세페이지로 함께 관리하기 위해, 빌더를
  // 연 상품이 속한 그룹의 모든 상품을 반환한다. 상세페이지 이미지는 이 그룹 전체에 동일하게
  // 저장하고, 대표이미지만 옵션별로 다르게 지정할 수 있게 한다.
  const getGroupProducts = useCallback((product: Product) => {
    const key = getProductGroupKey(product);
    const group = products.filter(p => getProductGroupKey(p) === key);
    // 상품 목록에 없는 임시 상품(헤더에서 바로 연 상세페이지)은 어느 그룹에도 안 걸리므로,
    // 빈 배열 대신 자기 자신 하나짜리 그룹으로 다룬다(빌더는 최소 한 개를 전제로 한다).
    return group.length > 0 ? group : [product];
  }, [products]);

  // 상세페이지는 길면 여러 장으로 잘려 오므로(빌더의 captureSlices) 이미지는 항상 배열로 받는다.
  const handleSaveFromDetailPageBuilder = useCallback(async (
    field: 'thumbnailDataUrl' | 'detailFile' | 'detailDataUrls',
    value: string | string[],
  ) => {
    // 임시 상품이면 값을 되돌려 넣을 행이 없으므로, 저장 = 완성된 상세페이지를 파일로 내려받기.
    // 파일 받기는 빌더(handleSave)가 크롬 다운로드 폴더로 직접 한다(폴더 창은 캡처 뒤라 막혀서 안 썼다).
    if (detailPageBuilderState.standalone || detailPageBuilderState.fromArchive) {
      if (field !== 'detailDataUrls') return;
      const backToList = detailPageBuilderState.fromArchive;
      closeDetailPageBuilder();
      if (backToList) {
        setActiveMenu('proposal');
        setCurrentView('productList');
      }
      return;
    }
    if (detailPageBuilderState.product) {
      if (field === 'detailDataUrls' || field === 'detailFile') {
        // 상세페이지(이미지/파일명)는 이 상품 하나가 아니라 같은 그룹의 옵션 전체에 동일하게 적용한다.
        const groupIds = new Set(getGroupProducts(detailPageBuilderState.product).map(p => p.id));
        // 잘린 전체를 detailDataUrls에 두고, 목록 미리보기가 보는 detailDataUrl에는 첫 장을 넣는다.
        // 상품등록에서 연 상세페이지는 늘 한 장이라 예전처럼 detailDataUrl만 채운다. 배열은
        // 실제로 잘렸을 때만 둔다 — 한 장뿐인데 배열까지 함께 두면 같은 이미지를 두 벌 저장하게 된다.
        const dataUrls = value as string[];
        const patch: Partial<Product> = field === 'detailFile'
          ? { detailFile: value as string }
          : { detailDataUrl: dataUrls[0], detailDataUrls: dataUrls.length > 1 ? dataUrls : undefined };
        setProducts(prev => prev.map(p => (groupIds.has(p.id) ? { ...p, ...patch } : p)));
      } else {
        handleProductChange(detailPageBuilderState.product.id, field, value as string);
      }
      // detailFile은 용량 때문에 JPEG로 대체될 때 이미지 저장 직전에 확장자만 맞추려고 함께 오는
      // 부수 업데이트라 여기서 완료 알림/모달 닫기를 트리거하지 않는다.
      if (field === 'detailDataUrls') {
        const count = (value as string[]).length;
        alert(count > 1
          ? `상세페이지가 ${count}장으로 나뉘어 저장되었습니다.`
          : '상세페이지 이미지로 저장되었습니다.');
        const productId = detailPageBuilderState.product.id;
        setDetailPageDoneId(productId);
        setTimeout(() => setDetailPageDoneId(prev => (prev === productId ? null : prev)), 1500);
      }
    }
    // 상품 상세페이지를 저장하면 그 행이 있는 로켓제안서 목록으로 돌아간다.
    if (field !== 'detailFile') {
      closeDetailPageBuilder();
      setActiveMenu('proposal');
    }
  }, [detailPageBuilderState.product, detailPageBuilderState.standalone, detailPageBuilderState.fromArchive, handleProductChange, closeDetailPageBuilder, getGroupProducts]);

  // 사진 갤러리에서 특정 사진을 특정 옵션의 대표이미지로 지정한다(옵션마다 다른 사진을 쓸 수 있게).
  // 대표이미지 지정은 상세페이지를 계속 작업 중인 상태에서의 부수 동작이라 모달을 닫지 않는다.
  const handleSaveThumbnailFromDetailPageBuilder = useCallback((productId: string, dataUrl: string) => {
    // 임시 상품은 products에 없으니 모달이 들고 있는 사본을 직접 갱신해야 지정 표시가 뜬다.
    if (detailPageBuilderState.standalone || detailPageBuilderState.fromArchive) {
      setDetailPageBuilderState(prev =>
        prev.product && prev.product.id === productId
          ? { ...prev, product: { ...prev.product, thumbnailDataUrl: dataUrl } }
          : prev
      );
      return;
    }
    handleProductChange(productId, 'thumbnailDataUrl', dataUrl);
  }, [detailPageBuilderState.standalone, detailPageBuilderState.fromArchive, handleProductChange]);

  const filteredProducts = products.filter(product => {
    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase().trim();
    const valuesToSearch = [
        product.url,
        product.memo,
        product.category,
        product.productName,
        product.sku,
        product.costPrice,
        product.supplyPrice,
        product.sellingPrice,
        product.margin,
        product.color,
        product.quantity,
        product.searchKeyword,
        `${product.sizeWidth}*${product.sizeHeight}*${product.sizeDepth}`,
        product.weight,
        product.manufacturer,
        product.countryOfOrigin,
        product.importer,
        product.recommendedAge,
        product.asContact,
        product.thumbnailFile,
        product.detailFile,
        product.labelFile,
    ];
    return valuesToSearch.some(value => (value || '').toLowerCase().includes(query));
  });

  // 게시판처럼 상품 하나(=같은 URL을 공유하는 옵션들)를 한 줄로 묶는다. 순서는 원래 목록에서
  // 그 그룹이 처음 등장하는 위치를 따른다.
  const productGroups = useMemo(() => {
    const groups: { key: string; products: Product[] }[] = [];
    const groupIndexByKey = new Map<string, number>();
    filteredProducts.forEach(product => {
      const key = getProductGroupKey(product);
      const existingIndex = groupIndexByKey.get(key);
      if (existingIndex !== undefined) {
        groups[existingIndex].products.push(product);
      } else {
        groupIndexByKey.set(key, groups.length);
        groups.push({ key, products: [product] });
      }
    });
    return groups;
  }, [filteredProducts]);

  // 검색 중일 때는 어느 그룹이 접혀있든 상관없이 검색 결과가 바로 보여야 하므로 전부 펼친다.
  const isSearching = searchQuery.trim().length > 0;

  return (
    <div className="min-h-screen text-slate-200 flex">
      <AppSidebar
        active={activeMenu}
        onSelect={selectMenu}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={toggleSidebarCollapsed}
        badges={{ 'coupang-flow': shipDeadline.length, 'product-keywords': unkeyed, 'coupang-sent': returnAlerts, 'ticket-requests': wmsTickets.count }}
      />
      <div className="flex-1 min-w-0">
      <OrderGuardBanner onGoOrder={() => setActiveMenu('coupang-order')} />
      {activeMenu === 'proposal' && (
      <div className="flex flex-col items-start p-4 sm:p-6 lg:p-8">
      <div className="w-full min-w-0 relative z-10">
      {currentView === 'renamer' ? (
        <ImageRenamer onBack={() => setCurrentView('products')} />
      ) : currentView === 'productList' ? (
        <ProductListPage
          entries={archivedProducts}
          onBack={() => setCurrentView('products')}
          onDelete={handleDeleteArchivedProduct}
          onClearAll={handleClearArchivedProducts}
          onUpdate={handleUpdateArchivedProduct}
          onAddManual={handleAddManualArchivedProduct}
          onOpenDetail={openDetailPageFromArchive}
          dateRange={archiveDateRange}
          onDateRangeChange={setArchiveDateRange}
          lookbackDays={archiveLookbackDays}
          onLookbackDaysChange={handleChangeArchiveLookbackDays}
        />
      ) : (
        <div className="w-full max-w-screen-2xl text-gray-900">
          <header className="flex flex-col sm:flex-row justify-between items-center mb-6 gap-3">
            <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                    onClick={handleOpenExtensionsPage}
                    className="inline-flex items-center justify-center p-1.5 bg-white border border-gray-300 text-gray-500 rounded-md hover:bg-gray-50 hover:text-gray-700 transition-colors flex-shrink-0 [&_svg]:h-4 [&_svg]:w-4"
                    title={extensionsLinkCopied ? 'chrome://extensions/ 복사됨! 새 탭에 붙여넣으세요' : 'chrome://extensions/ 주소 복사 (보안 정책상 브라우저가 바로 이동을 막아서, 주소를 복사한 뒤 새 탭에 직접 붙여넣어야 합니다)'}
                >
                    {extensionsLinkCopied ? <CheckIcon className="text-emerald-600" /> : <SettingsIcon />}
                </button>
                <button
                    onClick={handleAddProduct}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-colors"
                >
                    <PlusIcon />
                    <span className="hidden sm:inline">상품 추가</span>
                </button>
                <div className="relative flex-1 sm:max-w-xs">
                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                        <SearchIcon />
                    </span>
                    <input
                        type="text"
                        placeholder="검색..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-10 pr-3 py-1.5 bg-white border border-gray-300 text-gray-900 text-sm placeholder:text-gray-400 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors"
                    />
                </div>
            </div>
            <div className="flex items-center gap-1 flex-wrap justify-end [&_svg]:h-4 [&_svg]:w-4 [&_svg]:mr-0">
                <button
                    onClick={handleSaveProducts}
                    disabled={saveStatus !== 'idle'}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                    <SaveIcon />
                    <span>{saveStatus === 'saving' ? '저장 중...' : saveStatus === 'saved' ? '저장됨!' : '저장'}</span>
                </button>
                <button
                    onClick={() => setCurrentView('productList')}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-colors"
                    title="URL/상품명/가격/바코드만 저장된 상품목록 보기"
                >
                    <ArchiveIcon />
                    <span className="hidden sm:inline">상품목록{archivedProducts.length > 0 ? ` (${archivedProducts.length})` : ''}</span>
                </button>
                <button
                    onClick={handleRemoveAllProducts}
                    className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-sm font-medium rounded-md focus:outline-none focus:ring-2 transition-colors ${
                        confirmResetAll
                        ? 'bg-red-600 text-white hover:bg-red-500 focus:ring-red-400'
                        : 'bg-white border border-gray-300 text-red-600 hover:bg-red-50 focus:ring-red-400'
                    }`}
                    aria-label="Reset all products"
                  >
                    <BroomIcon />
                    <span className="hidden sm:inline">{confirmResetAll ? '확인' : '초기화'}</span>
                </button>
                <button
                    onClick={() => setCurrentView('renamer')}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-colors"
                    title="옵션명 생성"
                >
                    <CameraIcon />
                    <span className="hidden sm:inline">옵션명</span>
                </button>
               <input
                type="file"
                id="bulk-thumbnail-upload"
                multiple
                accept="image/*"
                className="hidden"
                onChange={handleBulkThumbnailUpload}
              />
              <label
                htmlFor="bulk-thumbnail-upload"
                className="cursor-pointer inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-colors"
                title="대표이미지 일괄 업로드"
              >
                <DocumentAddIcon />
                <span className="hidden sm:inline">대표 일괄</span>
              </label>
              <input
                type="file"
                id="bulk-detail-upload"
                multiple
                accept="image/*"
                className="hidden"
                onChange={handleBulkDetailImageUpload}
              />
              <label
                htmlFor="bulk-detail-upload"
                className="cursor-pointer inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-colors"
                title="상세이미지 일괄 업로드"
              >
                <DocumentAddIcon />
                <span className="hidden sm:inline">상세 일괄</span>
              </label>
            </div>
          </header>

          <div className="space-y-3">
            {productGroups.map((group, groupIdx) => {
              const groupProductIds = group.products.map(p => p.id);
              const isExpanded = isSearching || groupProductIds.some(id => expandedProductIds.has(id));
              return (
                <div key={group.key}>
                  <ProductGroupSummary
                    groupIndex={groupIdx + 1}
                    products={group.products}
                    isExpanded={isExpanded}
                    onToggle={() => toggleGroupExpanded(groupProductIds)}
                    onProductChange={handleProductChange}
                    onImportFrom1688={handleImportFrom1688}
                    isImportingFrom1688={importing1688ProductIds.has(group.products[0].id)}
                    onOpenCategoryFinder={setCategoryFinderProductId}
                    onGenerateQuote={handleGenerateProductQuote}
                    onOpenDetailPageBuilder={openDetailPageBuilder}
                    isDetailPageDone={detailPageDoneId === group.products[0].id}
                    onIntegratedDownload={handleIntegratedDownload}
                    isIntegratedDownloading={integratedDownloadingId === group.products[0].id}
                    isIntegratedDownloadDone={integratedDownloadDoneId === group.products[0].id}
                    onArchiveGroup={handleArchiveProductGroup}
                    isArchiveDoneExternal={integratedDownloadArchiveDoneId === group.products[0].id}
                  />
                  {isExpanded && (
                    <div className="mt-3 ml-3 pl-4 border-l-2 border-gray-200 space-y-4">
                      {group.products.map((product, optionIndex) => (
                        <div
                          key={product.id}
                          className={`overflow-visible transition-all duration-200 ${activeProductId === product.id ? 'z-[100] relative' : 'z-0 relative'}`}
                        >
                          <ProductRow
                            product={product}
                            displayIndex={optionIndex}
                            onProductChange={handleProductChange}
                            onRemoveProduct={handleRemoveProduct}
                            onDuplicateProduct={handleDuplicateProduct}
                            onGenerateLabel={openLabelModal}
                            onGenerateBarcodeLabel={openBarcodeLabelModal}
                            onOpenMemoModal={openMemoModal}
                            onOpenMarginCalculator={openMarginCalculator}
                            onCopyFromAbove={handleCopyFromAbove}
                            onOpenImageEditor={openImageEditor}
                            onMenuToggle={(isOpen) => setActiveProductId(isOpen ? product.id : null)}
                            onSetCustomField={handleSetProductCustomField}
                            onRemoveCustomField={handleRemoveProductCustomField}
                            onTogglePackageSizeSameAsProduct={handleTogglePackageSizeSameAsProduct}
                            onGenerateProductQuote={handleGenerateProductQuote}
                            isGeneratingQuote={generatingProductQuoteId === product.id}
                            onImportProductQuote={handleImportProductQuote}
                            isImportingQuote={importingProductQuoteId === product.id}
                            use1688AiTranslation={use1688AiTranslation}
                            onToggle1688AiTranslation={handleToggle1688AiTranslation}
                            onImportMarginFromClipboard={handleImportMarginFromClipboard}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* 아래 단추는 두 묶음으로 나눈다: 왼쪽은 엑셀 내려받기, 오른쪽은 견적서 일.
              색을 채우지 않고 흰 바탕으로 두어 화면이 어지럽지 않게 한다. */}
          <div className="mt-8 flex flex-wrap justify-center items-center gap-2">
              <button
                onClick={handleGenerateSampleExcel}
                disabled={isSampleExporting}
                title="상품등록 샘플 엑셀을 내려받습니다"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-300 text-gray-700 text-sm font-semibold rounded-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-300 transition-colors disabled:text-gray-300 disabled:border-gray-200"
              >
                <DownloadIcon />
                <span>{isSampleExporting ? '생성 중…' : '샘플'}</span>
              </button>
              <button
                onClick={handleGenerateProposalExcel}
                disabled={isExporting}
                title="제안상품목록 엑셀을 내려받습니다"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-300 text-gray-700 text-sm font-semibold rounded-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-300 transition-colors disabled:text-gray-300 disabled:border-gray-200"
              >
                <DownloadIcon />
                <span>{isExporting ? '생성 중…' : '제안상품목록'}</span>
              </button>

              <div className="w-px h-6 bg-gray-200 mx-2" />

              <button
                onClick={() => setIsQuoteModalOpen(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-300 text-gray-700 text-sm font-semibold rounded-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-300 transition-colors"
              >
                <DocumentAddIcon />
                견적서 생성
              </button>
              <button
                onClick={() => setIsQuoteTemplateManagerOpen(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-300 text-gray-700 text-sm font-semibold rounded-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-300 transition-colors"
              >
                <TagIcon />
                견적서 등록
              </button>
              <button
                onClick={() => setIsQuoteSettingsModalOpen(true)}
                title="견적서 고정값 설정"
                aria-label="견적서 고정값 설정"
                className="flex items-center justify-center p-2 bg-white border border-gray-300 text-gray-500 rounded-lg hover:bg-gray-50 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-300 transition-colors"
              >
                <SettingsIcon />
              </button>
          </div>
        </div>
      )}
      </div>
      </div>
      )}
      {activeMenu === 'collect' && <CollectHubPage />}
      {activeMenu === 'barcode' && (
        <div className="p-4 sm:p-6 lg:p-8">
          <BarcodeGalleryPage entries={archivedProducts} />
        </div>
      )}
      {/* 사무실재고: 한중발주 여유에서 자동 계산(예전 손으로 적던 화면 대신). */}
      {activeMenu === 'product-manage' && <OfficeStockPage />}
      {activeMenu === 'rocket-stock' && <StockHistoryPage mode="rocket" />}
      {activeMenu === 'rocket-sales' && <StockHistoryPage mode="sales" />}
      {activeMenu === 'rocket-in' && <ReceiveHistoryPage />}
      {activeMenu === 'coupang-flow' && <CoupangFlowPage onNavigate={setActiveMenu} view="board" />}
      {activeMenu === 'coupang-flow-list' && <CoupangFlowPage onNavigate={setActiveMenu} view="list" />}
      {activeMenu === 'coupang-order' && <CoupangOrderPage onGoShipOut={() => setActiveMenu('coupang-ship')} />}
      {activeMenu === 'coupang-ship' && <CoupangShipPage onGoOrder={() => setActiveMenu('coupang-order')} />}
      {activeMenu === 'coupang-send' && <CoupangSendPage onGoShip={() => setActiveMenu('coupang-ship')} view="waiting" />}
      {activeMenu === 'coupang-sent' && <CoupangSendPage onGoShip={() => setActiveMenu('coupang-ship')} view="sent" />}
      {activeMenu === 'order-search' && <OrderSearchPage onNavigate={setActiveMenu} />}
      {/* 수입입고는 한중발주 화면 안으로 합쳤다(예전 주소 #import-in으로 와도 한중발주를 보여준다). */}
      {(activeMenu === 'cn-order' || activeMenu === 'import-in') && <HanjungOrderPage />}
      {activeMenu === 'warehouse-in' && <WarehouseInPage />}
      {activeMenu === 'product-keywords' && <ProductKeywordPage />}
      {activeMenu === 'ledger' && <LedgerPage />}
      {activeMenu === 'tax' && <TaxPage />}
      {/* 화면이 있는 메뉴는 여기 빠짐없이 적는다(빠지면 그 화면 아래에 "준비중인 메뉴"가 같이 떴다). */}
      {!['collect', 'proposal', 'detail', 'product-manage', 'product-keywords', 'rocket-stock', 'rocket-sales', 'rocket-in', 'order-search', 'coupang-flow', 'coupang-flow-list', 'coupang-order', 'coupang-ship', 'coupang-send', 'coupang-sent', 'cn-order', 'import-in', 'warehouse-in', 'ledger', 'tax'].includes(activeMenu) && <MenuPlaceholder id={activeMenu} />}
      {/* 상세페이지 에디터는 상품 행에서 연 것과 카테고리 탭에서 연 것을 따로 둔다. 둘 다 계속
          떠 있게 두고 숨겨만 둬서, 메뉴·탭을 오가도 작업 중인 내용이 날아가지 않는다.
          카테고리 탭 쪽은 탭마다 key를 달리 줘서 탭을 바꾸면 그 탭의 저장본으로 새로 뜬다. */}
      <div className={activeMenu === 'detail' && detailPageBuilderState.isOpen ? 'h-screen flex flex-col' : 'hidden'}>
        <DetailCategoryTabs
          categories={detailCategories}
          productTabLabel={detailPageBuilderState.standalone ? null : (detailPageBuilderState.product?.productName ?? '')}
          activeCategoryId={activeDetailCategoryId}
          onSelect={selectDetailCategory}
          onAdd={addDetailCategory}
          onRemove={removeDetailCategory}
          onRename={renameDetailCategory}
          pages={activeDetailPages}
          activePageId={activeDetailPage.id}
          onSelectPage={selectDetailPage}
          onAddPage={addDetailPage}
          onRenamePage={renameDetailPage}
          onRemovePage={removeDetailPage}
          onMovePage={moveDetailPage}
          onCopyPage={copyDetailPage}
        />
        <div className="flex-1 min-h-0">
          <DetailPageBuilderModal
            key="product"
            isOpen={detailPageBuilderState.isOpen && !detailPageBuilderState.standalone}
            onClose={leaveDetailPageBuilder}
            product={detailPageBuilderState.standalone ? null : (products.find(p => p.id === detailPageBuilderState.product?.id) ?? detailPageBuilderState.product)}
            groupProducts={detailPageBuilderState.standalone || !detailPageBuilderState.product
              ? []
              : detailPageBuilderState.fromArchive ? [detailPageBuilderState.product] : getGroupProducts(detailPageBuilderState.product)}
            onSave={handleSaveFromDetailPageBuilder}
            onSaveThumbnail={handleSaveThumbnailFromDetailPageBuilder}
            templateId="basic"
            importedPhotos={importedDetailPhotos}
            onImportedPhotosUsed={() => setImportedDetailPhotos(null)}
            embedded
          />
          {movingDetailPage || copyingDetailPage ? (
            <div className="h-full flex items-center justify-center text-slate-400 text-sm">{copyingDetailPage ? '상페를 복사하는 중…' : '상페를 옮기는 중…'}</div>
          ) : (
          <DetailPageBuilderModal
            key={`category-${activeDetailCategoryId}-${activeDetailPage.id}-${activeDetailTemplate}`}
            isOpen={detailPageBuilderState.isOpen && detailPageBuilderState.standalone}
            onClose={leaveDetailPageBuilder}
            product={detailPageBuilderState.standalone ? detailPageBuilderState.product : null}
            groupProducts={detailPageBuilderState.standalone && detailPageBuilderState.product ? [detailPageBuilderState.product] : []}
            onSave={handleSaveFromDetailPageBuilder}
            onSaveThumbnail={handleSaveThumbnailFromDetailPageBuilder}
            templateId="kimchi"
            draftId={draftIdForPage(activeDetailCategoryId, activeDetailPage.id, activeDetailTemplate)}
            sectionTemplate={activeDetailTemplate}
            onChangeSectionTemplate={changeDetailCategoryTemplate}
            commonCategoryId={activeDetailCategoryId}
            commonDefaultDesign={defaultCommonDesign(detailCategories.findIndex(c => c.id === activeDetailCategoryId))}
            commonPageKey={commonPageKey(activeDetailCategoryId, activeDetailPage.id)}
            sectionCopyTargets={detailCategories.flatMap(c => getCategoryPages(c).map(p => ({
              label: `${c.name} · ${p.name}${(p.template ?? 'kimchi') !== activeDetailTemplate ? ` (${(p.template ?? 'kimchi') === 'green' ? '2번' : '1번'} 틀)` : ''}`,
              // 그 상페가 쓰는 틀의 저장본에 넣는다(틀마다 저장본이 따로라, 다른 틀 저장본에 넣으면 열어도 안 보인다).
              draftId: draftIdForPage(c.id, p.id, p.template ?? 'kimchi'),
              otherTemplate: (p.template ?? 'kimchi') !== activeDetailTemplate,
            }))).filter(t => t.draftId !== draftIdForPage(activeDetailCategoryId, activeDetailPage.id, activeDetailTemplate))}
            embedded
          />
          )}
        </div>
      </div>
      </div>

      {/* Off-screen: 통합다운이 라벨 모달을 열지 않고 라벨 이미지를 캡처하기 위한 숨김 렌더링 */}
      <div style={{ position: 'fixed', top: 0, left: '-9999px', pointerEvents: 'none' }} aria-hidden="true">
        {labelCaptureProduct && <ProductLabel ref={hiddenLabelCaptureRef} product={labelCaptureProduct} />}
      </div>

      {isLabelModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex justify-center items-center z-[1000] p-4 transition-opacity duration-300" onClick={closeLabelModal}>
          <div className="bg-slate-800 rounded-xl shadow-2xl max-w-3xl w-full p-6 sm:p-8 relative transform transition-all duration-300 scale-95" onClick={e => e.stopPropagation()}>
            <button onClick={closeLabelModal} className="absolute top-4 right-4 text-slate-400 hover:text-slate-200 transition-colors" aria-label="Close modal">
              <CloseIcon />
            </button>
            <h2 className="text-2xl font-bold text-slate-100 mb-6">생성된 라벨 이미지</h2>
            
            <div className="absolute -left-[9999px] top-0 opacity-0" aria-hidden="true">
                <ProductLabel ref={labelRef} product={currentProductForLabel} />
            </div>

            <div className="bg-slate-700 rounded-lg p-4 min-h-[400px] flex flex-col justify-center items-center border border-slate-600">
                {isGenerating && (
                    <div className="flex flex-col items-center gap-4 text-slate-400">
                        <svg className="animate-spin h-8 w-8 text-blue-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        <span>이미지 생성 중...</span>
                    </div>
                )}
                {!isGenerating && generatedLabelImage && (
                    <img src={generatedLabelImage} alt="Generated Product Label" className="max-w-full h-auto object-contain rounded-md shadow-md" />
                )}
                {!isGenerating && !generatedLabelImage && (
                    <p className="text-slate-400">이미지를 생성할 수 없습니다.</p>
                )}
            </div>

            {!isGenerating && generatedLabelImage && (
                <div className="mt-6 flex flex-col sm:flex-row justify-end gap-3">
                    <button onClick={closeLabelModal} className="px-4 py-2 bg-slate-600 text-slate-200 font-semibold rounded-lg hover:bg-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-400 transition-all duration-200">
                        닫기
                    </button>
                    <button onClick={downloadImage} className="flex items-center justify-center px-4 py-2 bg-blue-500 text-white font-semibold rounded-lg shadow-md hover:bg-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-all duration-200">
                        <DownloadIcon />
                        다운로드
                    </button>
                </div>
            )}
          </div>
        </div>
      )}

      {isBarcodeLabelModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex justify-center items-center z-[1000] p-4 transition-opacity duration-300" onClick={closeBarcodeLabelModal}>
          <div className="bg-slate-800 rounded-xl shadow-2xl max-w-3xl w-full p-6 sm:p-8 relative transform transition-all duration-300 scale-95" onClick={e => e.stopPropagation()}>
            <button onClick={closeBarcodeLabelModal} className="absolute top-4 right-4 text-slate-400 hover:text-slate-200 transition-colors" aria-label="Close modal">
              <CloseIcon />
            </button>
            <h2 className="text-2xl font-bold text-slate-100 mb-6">생성된 바코드 라벨 이미지</h2>

            <div className="absolute -left-[9999px] top-0 opacity-0" aria-hidden="true">
                <BarcodeLabel ref={barcodeLabelRef} product={currentProductForBarcodeLabel} />
            </div>

            <div className="bg-slate-700 rounded-lg p-4 min-h-[400px] flex flex-col justify-center items-center border border-slate-600">
                {isGeneratingBarcodeLabel && (
                    <div className="flex flex-col items-center gap-4 text-slate-400">
                        <svg className="animate-spin h-8 w-8 text-blue-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        <span>이미지 생성 중...</span>
                    </div>
                )}
                {!isGeneratingBarcodeLabel && generatedBarcodeLabelImage && (
                    <img src={generatedBarcodeLabelImage} alt="Generated Barcode Label" className="max-w-full h-auto object-contain rounded-md shadow-md" />
                )}
                {!isGeneratingBarcodeLabel && !generatedBarcodeLabelImage && (
                    <p className="text-slate-400">이미지를 생성할 수 없습니다.</p>
                )}
            </div>

            {!isGeneratingBarcodeLabel && generatedBarcodeLabelImage && (
                <div className="mt-6 flex flex-col sm:flex-row justify-end gap-3">
                    <button onClick={closeBarcodeLabelModal} className="px-4 py-2 bg-slate-600 text-slate-200 font-semibold rounded-lg hover:bg-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-400 transition-all duration-200">
                        닫기
                    </button>
                    <button onClick={downloadBarcodeLabelImage} className="flex items-center justify-center px-4 py-2 bg-blue-500 text-white font-semibold rounded-lg shadow-md hover:bg-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-400 transition-all duration-200">
                        <DownloadIcon />
                        다운로드
                    </button>
                </div>
            )}
          </div>
        </div>
      )}

      {marginCalculatorState.isOpen && (
        <MarginCalculatorModal
            isOpen={marginCalculatorState.isOpen}
            onClose={closeMarginCalculator}
            onSave={handleSaveMarginCalculator}
        />
      )}

      {isQuoteModalOpen && (
        <QuoteGeneratorModal
          isOpen={isQuoteModalOpen}
          onClose={() => setIsQuoteModalOpen(false)}
          products={products}
          onProductsUpdate={setProducts}
          fixedValues={quoteFixedValues}
        />
      )}

      <MissingFieldsModal
        isOpen={!!missingFieldsProductId}
        items={(() => {
          const product = products.find(p => p.id === missingFieldsProductId);
          if (!product) return [];
          const groupKey = getProductGroupKey(product);
          const groupProducts = products.filter(p => getProductGroupKey(p) === groupKey);
          return collectMissingFields(groupProducts);
        })()}
        onCancel={() => setMissingFieldsProductId(null)}
        onProceedAnyway={() => {
          const productId = missingFieldsProductId;
          setMissingFieldsProductId(null);
          if (productId) runGenerateProductQuote(productId);
        }}
      />

      <MissingFieldsModal
        isOpen={!!requiredFieldGaps}
        items={requiredFieldGaps ?? []}
        onCancel={() => setRequiredFieldGaps(null)}
        title="필수 항목이 비어 있습니다"
        description="선택한 발주서 양식의 6행에 '필수'로 표시된 항목이 비어 있어 생성할 수 없습니다. 상품등록에서 값을 채운 뒤 다시 시도해주세요."
      />

      {isQuoteSettingsModalOpen && (
        <QuoteSettingsModal
          isOpen={isQuoteSettingsModalOpen}
          onClose={() => setIsQuoteSettingsModalOpen(false)}
          values={quoteFixedValues}
          onSave={handleSaveQuoteFixedValues}
        />
      )}

      <CategoryPickModal
        isOpen={!!categoryPick}
        options={categoryPick?.options || []}
        onPick={(option) => {
          categoryPick?.resolve(option);
          setCategoryPick(null);
        }}
        onClose={() => {
          // 닫기만 하면 파일에 든 첫 카테고리로 넣는다(견적서 없이 두면 통합다운이 막힌다).
          categoryPick?.resolve(null);
          setCategoryPick(null);
        }}
      />

      <CategoryQuoteFinderModal
        isOpen={!!categoryFinderProductId}
        onClose={() => setCategoryFinderProductId(null)}
        productName={products.find(p => p.id === categoryFinderProductId)?.productName || ''}
        onDownloaded={handleCategoryQuoteDownloaded}
        quoteTemplateProfile={getQuoteTemplates(quoteFixedValues)[0]}
      />

      {isQuoteTemplateManagerOpen && (
        <QuoteTemplateManagerModal
          isOpen={isQuoteTemplateManagerOpen}
          onClose={() => setIsQuoteTemplateManagerOpen(false)}
          registrations={visibleQuoteTemplateRegistrations}
          onAdd={handleAddQuoteTemplateRegistration}
          onDelete={handleDeleteQuoteTemplateRegistration}
          onCleanupDuplicates={handleCleanupDuplicateQuoteTemplates}
          onUpdateCustomFieldNames={handleUpdateQuoteTemplateCustomFieldNames}
          onUpdateOptionFieldName={handleUpdateQuoteTemplateOptionFieldName}
          onResyncExposureAttributes={handleResyncExposureAttributeColumns}
          categories={categories}
          onDeleteCategory={handleDeleteCategory}
        />
      )}

      {memoModalState.isOpen && memoModalState.product && (
        <MemoModal
            isOpen={memoModalState.isOpen}
            onClose={closeMemoModal}
            onSave={handleSaveMemo}
            initialMemo={memoModalState.product.memo}
        />
      )}

      {imageEditorState.isOpen && (
        <ImageEditorModal
          isOpen={imageEditorState.isOpen}
          onClose={closeImageEditor}
          product={imageEditorState.product}
          onSave={handleSaveFromImageEditor}
        />
      )}

    </div>
  );
};

export default App;
