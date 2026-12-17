import { Injectable, Logger } from '@nestjs/common';

export interface OrderMailInfo {
  artworkTitle: string;
  /** Already formatted for display, e.g. "15.000,00 ₺". */
  amount: string;
  /** Where to follow the order in the web app. */
  link: string;
}

export interface ShipmentMailInfo extends OrderMailInfo {
  carrierName: string;
  trackingNumber: string;
  trackingUrl: string | null;
}

/**
 * No email provider is wired up yet — every message is only logged, so local
 * and pre-launch flows work end-to-end. Swap `send()` for a real provider
 * (ör. Resend, SES, SMTP) without touching the callers, which only depend on
 * the methods below. Bodies are plain Turkish text: the backend has no i18n
 * and doesn't know the recipient's language.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  sendVerificationCode(email: string, code: string): Promise<void> {
    this.logger.log(`Verification code for ${email}: ${code}`);
    return Promise.resolve();
  }

  /** Buyer: the payment went through. */
  sendPurchaseConfirmed(to: string, info: OrderMailInfo): Promise<void> {
    return this.send(
      [to],
      `Siparişiniz alındı: ${info.artworkTitle}`,
      `"${info.artworkTitle}" eserini ${info.amount} karşılığında satın aldınız. ` +
        `Eser kargoya verildiğinde takip numarasıyla size haber vereceğiz.\n\n` +
        `Siparişinizi takip edin: ${info.link}`,
    );
  }

  /** Artist + gallery admins: a paid order to ship. */
  sendNewOrder(to: string[], info: OrderMailInfo): Promise<void> {
    return this.send(
      to,
      `Yeni sipariş: ${info.artworkTitle}`,
      `"${info.artworkTitle}" ${info.amount} karşılığında satın alındı. ` +
        `Alıcının teslimat bilgileri ve kargo girişi panelde.\n\n${info.link}`,
    );
  }

  /** Buyer: shipped (or tracking corrected). */
  sendOrderShipped(to: string, info: ShipmentMailInfo): Promise<void> {
    return this.send(
      [to],
      `Siparişiniz kargoya verildi: ${info.artworkTitle}`,
      `"${info.artworkTitle}" ${info.carrierName} ile gönderildi.\n` +
        `Takip numarası: ${info.trackingNumber}\n` +
        (info.trackingUrl ? `Kargo takibi: ${info.trackingUrl}\n` : '') +
        `\nEseri teslim aldığınızda siparişinizden onaylayabilirsiniz: ${info.link}`,
    );
  }

  /** Buyer: chose bank transfer — where to send how much, with which code, by when. */
  sendBankTransferInstructions(
    to: string,
    info: OrderMailInfo & {
      bankName: string;
      accountHolder: string;
      iban: string;
      reference: string;
      /** Already formatted, e.g. "22.12.2026 15:00". */
      deadline: string;
    },
  ): Promise<void> {
    return this.send(
      [to],
      `Havale bilgileri: ${info.artworkTitle}`,
      `"${info.artworkTitle}" eseri ${info.deadline} tarihine kadar sizin için ayrıldı. ` +
        `Lütfen bu süre içinde aşağıdaki hesaba havale/EFT yapın ve açıklamaya ödeme kodunu yazın.\n\n` +
        `Tutar: ${info.amount}\nBanka: ${info.bankName}\nAlıcı: ${info.accountHolder}\n` +
        `IBAN: ${info.iban}\nAçıklama (ödeme kodu): ${info.reference}\n\n` +
        `Ödemeniz bize ulaştığında siparişinizi onaylayıp size haber vereceğiz: ${info.link}`,
    );
  }

  /** Artist: the gallery sent their share of a completed sale. */
  sendArtistPaid(to: string, info: OrderMailInfo): Promise<void> {
    return this.send(
      [to],
      `Satış ödemeniz gönderildi: ${info.artworkTitle}`,
      `"${info.artworkTitle}" satışından payınız olan ${info.amount} hesabınıza gönderildi.\n\n${info.link}`,
    );
  }

  /** Buyer: the gallery cancelled the order and refunded the payment. */
  sendOrderRefunded(to: string, info: OrderMailInfo): Promise<void> {
    return this.send(
      [to],
      `Siparişiniz iptal edildi: ${info.artworkTitle}`,
      `"${info.artworkTitle}" siparişiniz galeri tarafından iptal edildi ve ` +
        `${info.amount} tutarındaki ödemeniz iade edildi. İadenin kartınıza ` +
        `yansıması bankanıza göre birkaç gün sürebilir.\n\n${info.link}`,
    );
  }

  private send(to: string[], subject: string, text: string): Promise<void> {
    if (to.length === 0) return Promise.resolve();
    this.logger.log(`Mail to ${to.join(', ')} — ${subject}\n${text}`);
    return Promise.resolve();
  }
}
