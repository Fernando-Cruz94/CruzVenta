import { useEffect, useMemo, useState } from "react";
import type { SaleDetail } from "@cruzventa/db";
import { fileText, useDates } from "../backup.ts";
import { Modal } from "../components.tsx";
import { useApp } from "../context.tsx";
import type { MessageKey } from "../i18n/index.ts";
import type { SharedFile } from "../platform.ts";
import { drawTicket, loadLogo, ticketImage, ticketPdf, ticketRows, ticketText } from "../ticket.ts";

/** Shows the ticket exactly as it will be sent. */
export function TicketDialog({ sale, onClose }: { sale: SaleDetail; onClose(): void }) {
  const { platform, business, logo, t, notify } = useApp();
  const { dateTime } = useDates();
  const [working, setWorking] = useState(false);
  /** Undefined until the logo is ready. */
  const [image, setImage] = useState<HTMLImageElement | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void loadLogo(logo).then((found) => { if (current) setImage(found); });
    return () => { current = false; };
  }, [logo]);
  const rows = useMemo(() => (image === undefined ? null : ticketRows(sale, business, t, dateTime, image)), [sale, business, t, dateTime, image]);
  const [picture, setPicture] = useState<{ canvas: HTMLCanvasElement; url: string } | null>(null);
  useEffect(() => {
    if (!rows) return;
    try {
      const canvas = drawTicket(rows);
      setPicture({ canvas, url: canvas.toDataURL("image/png") });
    } catch (error) {
      console.error(error);
      notify("ticket_failed", true);
    }
  }, [rows, notify]);
  const name = fileText(t("ticket_file", { number: sale.number, business: business.name }));

  async function send(make: typeof ticketPdf, action: (file: SharedFile) => Promise<unknown>, good?: MessageKey) {
    if (!picture || working) return;
    setWorking(true);
    try {
      const done = await action(await make(picture.canvas, name));
      if (good && done !== false) notify(good);
    } catch (error) {
      console.error(error);
      notify("ticket_send_failed", true);
    } finally {
      setWorking(false);
    }
  }
  const { files } = platform;
  const action = (label: MessageKey, onClick: () => Promise<void>) => <button type="button" className="button" aria-disabled={working} onClick={() => void onClick()}>{t(label)}</button>;
  return (
    <Modal title={t("ticket")} onClose={onClose}>
      <div className="ticket-paper">{picture && rows && <img src={picture.url} alt={ticketText(rows)} />}</div>
      <div className="ticket-actions">
        {files.share && action("ticket_share_image", () => send(ticketImage, files.share!))}
        {files.share && action("ticket_share_pdf", () => send(ticketPdf, files.share!))}
        {files.copyImage && action("ticket_copy", () => send(ticketImage, files.copyImage!, "ticket_copied"))}
        {action("ticket_save_pdf", () => send(ticketPdf, files.save, "ticket_saved"))}
        {!files.share && action("ticket_save_image", () => send(ticketImage, files.save, "ticket_saved"))}
      </div>
      <div className="actions"><button type="button" className="button primary" onClick={onClose}>{t("close")}</button></div>
    </Modal>
  );
}
