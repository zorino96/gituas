"use client";

import { useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";

import { useLang, useT } from "@/lib/i18n/client";
import { uploadReason } from "@/lib/i18n/screens-fix-words";
import { waMediaCopy } from "@/lib/i18n/wa-media";
import { upload } from "@/lib/upload-client";
import { waMaxMb } from "@/lib/whatsapp/media-rules";
import { imageToJpeg } from "../publish/to-jpeg";

/** One file ready to go with the next WhatsApp message: already on our storage, `src` is the thumbnail. */
export interface WaAttachment {
  url: string;
  kind: "image" | "video";
  name: string;
  src: string;
}

/**
 * Picks one picture or video for the open WhatsApp chat and uploads it at once; nothing is sent until the owner presses send.
 * WhatsApp takes JPEG, PNG and WebP pictures (5 MB) and MP4 or 3GPP video (16 MB): other picture types become JPEG first.
 */
export function WaMediaBar({
  workspaceId,
  value,
  onChange,
  disabled,
}: {
  workspaceId: string;
  value: WaAttachment | null;
  onChange: (next: WaAttachment | null) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const copy = waMediaCopy(lang);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    const isVideo = file.type === "video/mp4" || file.type === "video/3gpp";
    const isImage = file.type.startsWith("image/");
    if (!isVideo && !isImage) return setError(copy.badType);
    setBusy(true);
    try {
      const keep = file.type === "image/jpeg" || file.type === "image/png" || file.type === "image/webp";
      const ready = isImage && !keep ? await imageToJpeg(file, t.publish) : file;
      const maxMb = waMaxMb(isVideo ? "video" : "image");
      if (ready.size > maxMb * 1024 * 1024) return setError(copy.tooBig(maxMb));
      const ext = isVideo ? (file.type === "video/3gpp" ? "3gp" : "mp4") : ready.type === "image/png" ? "png" : ready.type === "image/webp" ? "webp" : "jpg";
      const blob = await upload(`merchant/${workspaceId}/wa-${Date.now()}.${ext}`, ready, {
        access: "public",
        handleUploadUrl: "/api/app/upload",
        contentType: ready.type,
      });
      onChange({ url: blob.url, kind: isVideo ? "video" : "image", name: file.name, src: isImage ? URL.createObjectURL(ready) : "" });
    } catch (e) {
      setError(uploadReason(e, lang) ?? copy.uploadFailed);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div style={{ margin: "8px 0" }}>
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp,video/mp4,video/3gpp" onChange={(e) => void pick(e.target.files?.[0])} />
      {value ? (
        <div className="gm-row" style={{ gap: 10 }}>
          {value.src ? <img className="gm-thumb" src={value.src} alt="" /> : null}
          <span className="gm-text" dir="auto" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {value.name}
          </span>
          <button type="button" className="gm-btn quiet small" onClick={() => onChange(null)} disabled={disabled}>
            <X size={14} aria-hidden="true" />
            {copy.remove}
          </button>
        </div>
      ) : (
        <button type="button" className="gm-btn quiet small" onClick={() => input.current?.click()} disabled={busy || disabled}>
          <Paperclip size={14} aria-hidden="true" />
          {busy ? copy.uploading : copy.attach}
        </button>
      )}
      <p className="gm-hint" style={{ marginTop: 6 }}>{copy.hint}</p>
      {error && <p className="gm-err">{error}</p>}
    </div>
  );
}
