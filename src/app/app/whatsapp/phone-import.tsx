"use client";

// What the WhatsApp Business app shared (G-30): counts, and the phone contacts with whether each has written to the shop.
// Read-only: nothing here sends a message. Mobile-first: one column; names follow the text direction, phone numbers stay left-to-right.

import { useLang } from "@/lib/i18n/client";
import { waPhoneImportCopy } from "@/lib/whatsapp/phone-import-copy";

export interface PhoneImportView {
  chats: number;
  contacts: number;
  list: { key: string; name: string | null; phone: string | null; wroteToShop: boolean }[];
}

export function PhoneImport({ data }: { data: PhoneImportView }) {
  const c = waPhoneImportCopy(useLang());
  const more = data.contacts - data.list.length;
  return (
    <>
      <p className="gm-sec">{c.sec}</p>
      <div className="gm-card">
        <p className="gm-hint">{c.hint}</p>
        {data.chats + data.contacts === 0 ? (
          <p className="gm-sub">{c.empty}</p>
        ) : (
          <>
            <p className="gm-sub">{c.counts(data.chats, data.contacts)}</p>
            <p className="gm-hint">{c.optNote}</p>
            {data.list.length ? (
              <details>
                <summary className="gm-hint">{c.contactsLabel}</summary>
                <div className="gm-stack" style={{ marginTop: 8 }}>
                  {data.list.map((x) => (
                    <div key={x.key} className="gm-between">
                      <span dir="auto">
                        {x.name ?? ""} {x.phone ? <bdi className="gm-ltr" dir="ltr">+{x.phone}</bdi> : null}
                      </span>
                      <span className="gm-badge">{x.wroteToShop ? c.wrote : c.notWrote}</span>
                    </div>
                  ))}
                  {more > 0 ? <p className="gm-hint">{c.more(more)}</p> : null}
                </div>
              </details>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
