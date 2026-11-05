import { useRef } from 'react';
import { Download, Paperclip, Trash2, Upload } from 'lucide-react';
import { Button, IconButton, Spinner } from './ui';
import { attachmentUrl } from '../api/client';
import { formatBytes } from '../utils/format';

export const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
export const MAX_BYTES = 10 * 1024 * 1024;

export default function Attachments({ attachments, uploading, editable, onUpload, onDelete }) {
  const fileRef = useRef(null);
  if (!attachments.length && !editable) return null;
  const pick = () => fileRef.current?.click();
  const busy = uploading != null;

  return (
    <section className="mt-12" aria-labelledby="attachments-heading">
      <div className="mb-2.5 flex h-8 items-center justify-between">
        <h2 id="attachments-heading" className="label-section flex items-center gap-1.5">
          <Paperclip size={13} aria-hidden="true" /> Attachments{attachments.length > 0 && <span className="tabular-nums">({attachments.length})</span>}
        </h2>
        {editable && attachments.length > 0 && (
          <Button variant="ghost" size="sm" icon={Upload} loading={busy} onClick={pick}>
            {busy ? `${uploading}%` : 'Attach file'}
          </Button>
        )}
      </div>
      {editable && (
        <input ref={fileRef} type="file" hidden accept={ACCEPTED_TYPES.join(',')}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onUpload(f); }} />
      )}

      {attachments.length === 0 ? (
        <button type="button" onClick={pick} disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-card border border-dashed border-line-strong py-4 text-[13px] text-fg-3 transition-colors duration-150 hover:border-accent-text hover:bg-accent-soft/50 hover:text-accent-text">
          {busy ? <><Spinner size={13} /> Uploading {uploading}%</> : <><Upload size={15} aria-hidden="true" /> Attach images or PDFs, up to 10 MB</>}
        </button>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {attachments.map((a) => {
            const isImage = a.mimeType.startsWith('image/');
            return (
              <li key={a.id} className="group relative flex items-center gap-3 rounded-card border border-line bg-surface p-2 pr-2.5 transition-[border-color,box-shadow] duration-150 hover:border-line-strong hover:shadow-sm">
                <a href={attachmentUrl(a.id)} target="_blank" rel="noreferrer" className="absolute inset-0 rounded-card" aria-label={`Open ${a.originalName}`} />
                {isImage ? (
                  <img src={attachmentUrl(a.id)} alt="" className="h-11 w-11 shrink-0 rounded-control object-cover" loading="lazy" />
                ) : (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control bg-danger-soft text-[11px] font-semibold tracking-wide text-danger-text" aria-hidden="true">PDF</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-fg">{a.originalName}</p>
                  <p className="text-xs text-fg-3">{isImage ? 'Image' : 'PDF document'} · {formatBytes(a.size)}</p>
                </div>
                <div className="relative z-10 flex gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                  <IconButton as="a" href={attachmentUrl(a.id, true)} label={`Download ${a.originalName}`} icon={Download} iconSize={14} className="!h-7 !w-7" />
                  {editable && (
                    <IconButton label={`Delete ${a.originalName}`} icon={Trash2} iconSize={14} className="!h-7 !w-7 hover:!text-danger-text" onClick={() => onDelete(a)} />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
