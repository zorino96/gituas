"use client";

import { useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";

import { useLang, useT } from "@/lib/i18n/client";
import { dmMediaCopy } from "@/lib/i18n/dm-media";
import { uploadReason } from "@/lib/i18n/screens-fix-words";
import { dmMaxMb } from "@/lib/publishers/dm-media";
import type { Platform } from "@/lib/merchant/types";
import { upload } from "@/lib/upload-client";
import { imageToJpeg } from "../publish/to-jpeg";

/** One file ready to go with the next message: already on our storage, `src` is the thumbnail. */
export interface DmAttachment {
  url: string;
  kind: "image" | "video";
  name: string;
  src: string;
}

/**
 * Picks one picture or video for the open chat and uploads it at once; nothing is sent until the owner presses send.
 * Pictures that are not JPEG or PNG become JPEG first (Instagram takes only those two); size limits are checked before the upload.
 */
export function MediaBar({
  workspaceId,
  platform,
  value,
  onChange,
  disabled,
}: {
  workspaceId: string;
  platform: Platform;
  value: DmAttachment | null;
  onChange: (next: DmAttachment | null) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const copy = dmMediaCopy(lang);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    const isVideo = file.type.startsWith("video/");
    const isImage = file.type.startsWith("image/");
    if (!isVideo && !isImage) return setError(copy.badType);
    setBusy(true);
    try {
      const ready = isImage && file.type !== "image/jpeg" && file.type !== "image/png" ? await imageToJpeg(file, t.publish) : file;
      const maxMb = dmMaxMb(platform, isVideo ? "video" : "image");
      if (ready.size > maxMb * 1024 * 1024) return setError(copy.tooBig(maxMb));
      const ext = isVideo ? (file.type === "video/quicktime" ? "mov" : "mp4") : ready.type === "image/png" ? "png" : "jpg";
      const blob = await upload(`merchant/${workspaceId}/dm-${Date.now()}.${ext}`, ready, {
        access: "public",
        handleUploadUrl: "/api/app/upload",
        contentType: ready.type,
      });
      onChange({ url: blob.url, kind: isVideo ? "video" : "image", name: file.name, src: isImage ? URL.createObjectURL(ready) : "" });
    } catch (err) {
      setError(uploadReason(err, lang) ?? copy.uploadFailed);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div style={{ marginTop: 10 }}>
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" onChange={(e) => void pick(e.target.files?.[0])} />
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
