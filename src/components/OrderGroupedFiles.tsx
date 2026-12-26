import React from 'react';
import { Download, FileText, Palette, Printer } from 'lucide-react';
import { resolveFilePreviewUrl } from '../services/api';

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
    return `Mixed (${bwFiles.length} B&W, ${colourFiles.length} Colour)`;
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
  const { bwFiles, colourFiles } = classifyOrderFiles(files, orderColorMode);

  const groups = [
    {
      key: 'bw',
      label: 'Black & White Files',
      emptyText: 'No Black & White files',
      items: bwFiles,
      icon: Printer,
      badgeBg: '#E5E7EB',
      badgeColor: '#111827',
      cardBg: '#EFECE4',
      cardBorder: '#DAD5CB',
      headerBg: '#F4F3EF',
    },
    {
      key: 'colour',
      label: 'Colour Files',
      emptyText: 'No Colour files',
      items: colourFiles,
      icon: Palette,
      badgeBg: '#EDE9FE',
      badgeColor: '#5B21B6',
      cardBg: '#F5F3FF',
      cardBorder: '#DDD6FE',
      headerBg: '#FAF5FF',
    },
  ];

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
          <span>{title} ({files.length})</span>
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
            B&W: {bwFiles.length}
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
            Colour: {colourFiles.length}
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
              group.items.map((f, idx) => {
                const ext = (f.fileName || '').split('.').pop()?.toUpperCase() || 'PDF';
                const detailParts = [
                  f.paperSize || undefined,
                  f.copies ? `${f.copies} ${f.copies === 1 ? 'copy' : 'copies'}` : undefined,
                  !f.copies ? f.fileSize || `${f.pages || 1} pages` : undefined,
                ].filter(Boolean);

                return (
                  <div
                    key={`${group.key}-${idx}-${f.fileName || 'doc'}`}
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
                          href={f.fileUrl ? resolveFilePreviewUrl(f.fileUrl, { download: true, filename: f.fileName }) : '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={f.fileName}
                          onClick={e => {
                            e.preventDefault();
                            onDownload(f.fileUrl, f.fileName);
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
                          title={f.fileName}
                        >
                          {f.fileName || `Document_${idx + 1}.pdf`}
                        </a>
                        <span style={{ fontSize: 11, color: '#6B707B' }}>
                          {detailParts.join(' • ') || '1 page'}
                        </span>
                      </div>
                    </div>

                    {f.fileUrl && (
                      <button
                        type="button"
                        onClick={() => onDownload(f.fileUrl, f.fileName)}
                        title={`Download ${f.fileName || 'file'}`}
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
