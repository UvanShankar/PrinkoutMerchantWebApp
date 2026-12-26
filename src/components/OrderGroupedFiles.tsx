import React from 'react';
import { Download, FileText, Palette, Printer } from 'lucide-react';
import { downloadPdfPageSubset, resolveFilePreviewUrl } from '../services/api';

export interface OrderFileItem {
  fileName?: string;
  fileUrl?: string;
  fileSize?: string;
  pages?: number;
  copies?: number;
  paperSize?: string;
  paperType?: string;
  color?: string;
  colorMode?: string;
}

export interface ConsolidatedOrderFile {
  fileName: string;
  downloadName: string;
  fileUrl?: string;
  pageNumbers: number[];
  totalPages: number;
  paperSizes: string[];
  copiesLabel?: string;
  fallbackSize?: string;
  requiresSubsetExtraction: boolean;
}

function parsePdfPageName(rawName?: string): { baseName: string; pageNum: number | null } {
  const trimmed = (rawName || 'Document.pdf').trim();
  const match = trimmed.match(/^(.*?)\s*\(P\.(\d+)\)$/i);
  if (match) {
    return {
      baseName: match[1].trim() || 'Document.pdf',
      pageNum: parseInt(match[2], 10),
    };
  }
  return { baseName: trimmed, pageNum: null };
}

function formatPageRange(pages: number[]): string {
  if (pages.length === 0) return '';
  const sorted = Array.from(new Set(pages)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `${start}` : `${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `${start}` : `${start}–${end}`);
  return `${sorted.length === 1 ? 'Page' : 'Pages'} ${ranges.join(', ')}`;
}

function buildSubsetFilename(baseName: string, colorTag: 'BW' | 'Colour', pageLabel: string): string {
  const dotIdx = baseName.lastIndexOf('.');
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
  const ext = dotIdx > 0 ? baseName.slice(dotIdx) : '.pdf';
  const safePages = pageLabel.replace(/–/g, '-');
  return `${stem} (${colorTag} - ${safePages})${ext}`;
}

/**
 * Resolves whether an individual order file should be printed in Colour or Black & White,
 * falling back to order-level colorMode for legacy orders without per-file color metadata.
 */
export function isColourOrderFile(file: OrderFileItem, fallbackColorMode?: string): boolean {
  const perFileRaw = `${file.color || ''} ${file.colorMode || ''}`.trim().toLowerCase();
  if (perFileRaw) {
    if (perFileRaw === 'bw' || /\b(bw|b\/w|b&w|black|mono|gray|grey)\b/.test(perFileRaw)) {
      return false;
    }
    if (/\bcolou?r\b/.test(perFileRaw)) {
      return true;
    }
  }
  const orderMode = (fallbackColorMode || '').toLowerCase();
  return /\bcolou?r\b/.test(orderMode) && !/\b(mixed|bw|b\/w|b&w|black)\b/.test(orderMode);
}

/**
 * Splits order files cleanly into Black & White and Colour buckets.
 */
export function classifyOrderFiles(
  files: OrderFileItem[],
  fallbackColorMode?: string
): { bwFiles: OrderFileItem[]; colourFiles: OrderFileItem[] } {
  const bwFiles: OrderFileItem[] = [];
  const colourFiles: OrderFileItem[] = [];

  files.forEach(file => {
    if (isColourOrderFile(file, fallbackColorMode)) {
      colourFiles.push(file);
    } else {
      bwFiles.push(file);
    }
  });

  return { bwFiles, colourFiles };
}

/**
 * Merges multi-page "(P.n)" entries pointing to the same S3 PDF within each color bucket
 * so merchants see one clean downloadable file per PDF with its exact page range.
 */
function consolidateBucketFiles(
  bucketFiles: OrderFileItem[],
  totalSourcePagesByKey: Map<string, Set<number>>,
  colorTag: 'BW' | 'Colour'
): ConsolidatedOrderFile[] {
  const grouped = new Map<string, OrderFileItem[]>();

  bucketFiles.forEach(file => {
    const { baseName } = parsePdfPageName(file.fileName);
    const key = file.fileUrl ? `${file.fileUrl}::${baseName}` : baseName;
    const list = grouped.get(key) || [];
    list.push(file);
    grouped.set(key, list);
  });

  const results: ConsolidatedOrderFile[] = [];
  grouped.forEach((items, key) => {
    const { baseName } = parsePdfPageName(items[0].fileName);
    const pageNumbers: number[] = [];
    const paperSizes = new Set<string>();
    const copiesSet = new Set<number>();
    let totalFallbackPages = 0;

    items.forEach(item => {
      const parsed = parsePdfPageName(item.fileName);
      if (parsed.pageNum !== null) {
        pageNumbers.push(parsed.pageNum);
      } else {
        totalFallbackPages += Math.max(1, Number(item.pages) || 1);
      }
      if (item.paperSize) paperSizes.add(item.paperSize);
      if (item.copies) copiesSet.add(Number(item.copies));
    });

    const uniqueSortedPages = Array.from(new Set(pageNumbers)).sort((a, b) => a - b);
    const totalPages = uniqueSortedPages.length > 0 ? uniqueSortedPages.length : Math.max(1, totalFallbackPages);
    const sourceTotalCount = totalSourcePagesByKey.get(key)?.size || totalPages;
    const isPdf = /\.pdf$/i.test(baseName);

    // Detect gaps (e.g. customer deleted a middle page) or split across B&W and Colour buckets
    const isContiguousFromStart =
      uniqueSortedPages.length === sourceTotalCount &&
      uniqueSortedPages[0] === 1 &&
      uniqueSortedPages[uniqueSortedPages.length - 1] === sourceTotalCount;
    const requiresSubsetExtraction =
      isPdf && uniqueSortedPages.length > 0 && (!isContiguousFromStart || sourceTotalCount > uniqueSortedPages.length);

    const pageLabel = formatPageRange(uniqueSortedPages);
    const downloadName = requiresSubsetExtraction && pageLabel
      ? buildSubsetFilename(baseName, colorTag, pageLabel)
      : baseName;

    let copiesLabel: string | undefined;
    if (copiesSet.size === 1) {
      const c = Array.from(copiesSet)[0];
      copiesLabel = `${c} ${c === 1 ? 'copy' : 'copies'}`;
    } else if (copiesSet.size > 1) {
      copiesLabel = 'Varying copies';
    }

    results.push({
      fileName: baseName,
      downloadName,
      fileUrl: items[0].fileUrl,
      pageNumbers: uniqueSortedPages,
      totalPages,
      paperSizes: Array.from(paperSizes),
      copiesLabel,
      fallbackSize: items[0].fileSize,
      requiresSubsetExtraction,
    });
  });

  return results;
}

/**
 * Computes a concise order-level color mode summary from per-file metadata when available.
 */
export function getOrderColorSummary(files?: OrderFileItem[], fallbackColorMode?: string): string {
  if (!files || files.length === 0) {
    return fallbackColorMode || 'Black & White';
  }
  const hasExplicitColor = files.some(f => Boolean(f.color || f.colorMode));
  if (!hasExplicitColor && fallbackColorMode) {
    return fallbackColorMode;
  }
  const { bwFiles, colourFiles } = classifyOrderFiles(files, fallbackColorMode);
  if (bwFiles.length > 0 && colourFiles.length > 0) {
    return `Mixed (${bwFiles.length} B&W, ${colourFiles.length} Colour pages)`;
  }
  return colourFiles.length > 0 ? 'Colour' : 'Black & White';
}

interface OrderGroupedFilesProps {
  files: OrderFileItem[];
  orderColorMode?: string;
  onDownload: (fileUrl?: string, fileName?: string) => void;
  title?: string;
}

export const OrderGroupedFiles: React.FC<OrderGroupedFilesProps> = ({
  files,
  orderColorMode,
  onDownload,
  title = 'Uploaded Documents',
}) => {
  const totalSourcePagesByKey = new Map<string, Set<number>>();
  files.forEach(file => {
    const { baseName, pageNum } = parsePdfPageName(file.fileName);
    const key = file.fileUrl ? `${file.fileUrl}::${baseName}` : baseName;
    const set = totalSourcePagesByKey.get(key) || new Set<number>();
    if (pageNum !== null) set.add(pageNum);
    totalSourcePagesByKey.set(key, set);
  });

  const { bwFiles, colourFiles } = classifyOrderFiles(files, orderColorMode);
  const bwConsolidated = consolidateBucketFiles(bwFiles, totalSourcePagesByKey, 'BW');
  const colourConsolidated = consolidateBucketFiles(colourFiles, totalSourcePagesByKey, 'Colour');

  const handleGroupDownload = (item: ConsolidatedOrderFile) => {
    if (item.requiresSubsetExtraction && item.pageNumbers.length > 0) {
      void downloadPdfPageSubset(item.fileUrl, item.downloadName, item.pageNumbers);
      return;
    }
    onDownload(item.fileUrl, item.downloadName);
  };

  const groups = [
    {
      key: 'bw',
      label: 'Black & White Files',
      emptyText: 'No Black & White files',
      items: bwConsolidated,
      rawPageCount: bwFiles.length,
      icon: Printer,
      badgeBg: '#E5E7EB',
      badgeColor: '#111827',
      cardBorder: '#DAD5CB',
      headerBg: '#F4F3EF',
    },
    {
      key: 'colour',
      label: 'Colour Files',
      emptyText: 'No Colour files',
      items: colourConsolidated,
      rawPageCount: colourFiles.length,
      icon: Palette,
      badgeBg: '#EDE9FE',
      badgeColor: '#5B21B6',
      cardBorder: '#DDD6FE',
      headerBg: '#FAF5FF',
    },
  ];

  const uniqueFilesCount = bwConsolidated.length + colourConsolidated.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: '#1A1C20' }}>
          <FileText size={15} />
          <span>{title} ({uniqueFilesCount})</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 999,
              backgroundColor: '#E5E7EB',
              color: '#111827',
            }}
          >
            B&W: {bwConsolidated.length} ({bwFiles.length}p)
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 999,
              backgroundColor: '#EDE9FE',
              color: '#5B21B6',
            }}
          >
            Colour: {colourConsolidated.length} ({colourFiles.length}p)
          </span>
        </div>
      </div>

      {groups.map(group => {
        const GroupIcon = group.icon;
        return (
          <div
            key={group.key}
            style={{
              border: `1px solid ${group.cardBorder}`,
              borderRadius: 10,
              padding: '10px 10px',
              backgroundColor: group.headerBg,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: group.badgeColor }}>
                <GroupIcon size={13} />
                <span>{group.label}</span>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '1px 7px',
                  borderRadius: 999,
                  backgroundColor: group.badgeBg,
                  color: group.badgeColor,
                }}
              >
                {group.items.length}
              </span>
            </div>

            {group.items.length === 0 ? (
              <div style={{ fontSize: 11.5, color: '#8E929B', padding: '2px 2px' }}>
                {group.emptyText}
              </div>
            ) : (
              group.items.map((item, idx) => {
                const ext = item.fileName.split('.').pop()?.toUpperCase() || 'PDF';
                const pageSummary = item.pageNumbers.length > 0
                  ? `${formatPageRange(item.pageNumbers)} (${item.totalPages} ${item.totalPages === 1 ? 'page' : 'pages'})`
                  : (item.fallbackSize || `${item.totalPages} ${item.totalPages === 1 ? 'page' : 'pages'}`);
                const detailParts = [
                  pageSummary,
                  item.paperSizes.join(', ') || undefined,
                  item.copiesLabel || undefined,
                ].filter(Boolean);

                return (
                  <div
                    key={`${group.key}-${idx}-${item.fileName}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 10px',
                      borderRadius: 8,
                      backgroundColor: '#FFFFFF',
                      border: `1px solid ${group.cardBorder}`,
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: 6,
                          backgroundColor: ext === 'PDF' ? '#EF4444' : '#3B82F6',
                          color: '#FFFFFF',
                          fontSize: 9,
                          fontWeight: 800,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {ext.slice(0, 4)}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                        <a
                          href={item.fileUrl ? resolveFilePreviewUrl(item.fileUrl, { download: true, filename: item.downloadName }) : '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={item.downloadName}
                          onClick={e => {
                            e.preventDefault();
                            handleGroupDownload(item);
                          }}
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: '#1A1C20',
                            textDecoration: 'none',
                            whiteSpace: 'nowrap',
                            textOverflow: 'ellipsis',
                            overflow: 'hidden',
                          }}
                          title={item.fileName}
                        >
                          {item.fileName}
                        </a>
                        <span style={{ fontSize: 11, color: '#6B707B' }}>
                          {detailParts.join(' • ')}
                        </span>
                      </div>
                    </div>

                    {item.fileUrl && (
                      <button
                        type="button"
                        onClick={() => handleGroupDownload(item)}
                        title={`Download ${item.downloadName}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '4px 8px',
                          borderRadius: 6,
                          border: 'none',
                          backgroundColor: '#1C1D21',
                          color: '#FFFFFF',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                          flexShrink: 0,
                        }}
                      >
                        <Download size={11} />
                        <span>Download</span>
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        );
      })}
    </div>
  );
};
