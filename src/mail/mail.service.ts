import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';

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

export type CodePurpose = 'LOGIN' | 'REGISTER' | 'PASSWORD_RESET';

const CODE_MAIL: Record<CodePurpose, { subject: string; intro: string }> = {
  LOGIN: { subject: 'Giriş kodunuz', intro: 'Giriş yapmak için kodunuz:' },
  REGISTER: {
    subject: 'E-posta doğrulama kodunuz',
    intro: 'Üyeliğinizi tamamlamak için kodunuz:',
  },
  PASSWORD_RESET: {
    subject: 'Şifre yenileme kodunuz',
    intro: 'Yeni bir şifre belirlemek için kodunuz:',
  },
};

/**
 * Sends over SMTP (any provider, see env.validation.ts). Without SMTP_HOST
 * nothing is sent: mails are logged, so local flows work end-to-end — except
 * in production, where codes must not end up in the log and the request fails
 * instead. Bodies are plain Turkish text: the backend has no i18n and doesn't
 * know the recipient's language.
 */
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter | null;
  private readonly from: string | undefined;
  private readonly production: boolean;
  private readonly frontendUrl: string;

  constructor(config: ConfigService) {
    const host = config.get<string>('SMTP_HOST');
    const port = config.get<number>('SMTP_PORT') ?? 587;
    const user = config.get<string>('SMTP_USER');
    this.from = config.get<string>('MAIL_FROM');
    this.production = config.get<string>('NODE_ENV') === 'production';
    this.frontendUrl = (
      config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');
    this.transport = host
      ? createTransport({
          pool: true,
          host,
          port,
          secure: port === 465,
          // 587 starts in plain text; never hand over the password that way.
          requireTLS: port !== 465,
          ...(user && {
            auth: { user, pass: config.get<string>('SMTP_PASS') ?? '' },
          }),
          // The sign-in form waits on this.
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        })
      : null;
    if (!host) this.logger.warn('SMTP_HOST not set — no e-mail is sent');
  }

  onModuleDestroy(): void {
    this.transport?.close();
  }

  /** Throws when it can't be sent — the user is waiting for it. */
  async sendVerificationCode(
    email: string,
    code: string,
    purpose: CodePurpose,
  ): Promise<void> {
    if (!this.transport && this.production) {
      this.logger.error('Verification code not sent: SMTP_HOST not set');
      throw new Error('Mail is not configured');
    }
    const { subject, intro } = CODE_MAIL[purpose];
    try {
      await this.deliver(
        [email],
        subject,
        `${intro}\n\n${code}\n\nKod 10 dakika geçerlidir. Bu isteği siz ` +
          `yapmadıysanız bu e-postayı dikkate almayın ve kodu kimseyle paylaşmayın.`,
      );
    } catch (error) {
      this.logger.error(
        `Verification mail failed: ${(error as Error).message}`,
      );
      throw error;
    }
  }

  sendPasswordChanged(to: string): void {
    void this.send(
      [to],
      'Şifreniz değiştirildi',
      `Hesabınızın şifresi değiştirildi ve diğer cihazlardaki oturumlarınız kapatıldı.\n\n` +
        `Bu işlemi siz yapmadıysanız giriş ekranındaki "Şifremi unuttum" ile hemen yeni bir şifre belirleyin: ${this.frontendUrl}/home`,
    );
  }

  sendNewDeviceSignIn(to: string, userAgent?: string): void {
    const when = new Intl.DateTimeFormat('tr-TR', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'Europe/Istanbul',
    }).format(new Date());
    void this.send(
      [to],
      'Hesabınıza yeni bir cihazdan giriş yapıldı',
      `Zaman: ${when}\nCihaz: ${userAgent?.slice(0, 300) ?? 'bilinmiyor'}\n\n` +
        `Bu sizseniz bir şey yapmanız gerekmez. Değilseniz şifrenizi değiştirin; ` +
        `bu, diğer tüm oturumları da kapatır: ${this.frontendUrl}/dashboard`,
    );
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

  /** Artist: someone asked about one of their works. */
  sendQuestionAsked(to: string, artworkTitle: string, question: string): void {
    void this.send(
      [to],
      `Eseriniz hakkında yeni soru: ${artworkTitle}`,
      `"${artworkTitle}" hakkında bir soru soruldu:\n\n${question}\n\n` +
        `Panelinizdeki "Gelen Sorular" sayfasından cevaplayabilirsiniz: ${this.frontendUrl}/dashboard`,
    );
  }

  /** Asker: their question was answered. */
  sendQuestionAnswered(
    to: string,
    artworkTitle: string,
    question: string,
    answer: string,
  ): void {
    void this.send(
      [to],
      `Sorunuz cevaplandı: ${artworkTitle}`,
      `"${artworkTitle}" hakkındaki sorunuz:\n${question}\n\nCevap:\n${answer}\n\n` +
        `Tüm sorularınız panelinizdeki "Sorularım" sayfasında: ${this.frontendUrl}/dashboard`,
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

  /**
   * Order and account notices: a mail problem is logged and never fails — or
   * holds up — the purchase or shipment it's about.
   */
  private send(to: string[], subject: string, text: string): Promise<void> {
    if (to.length > 0) {
      this.deliver(to, subject, text).catch((error: Error) =>
        this.logger.error(`Mail "${subject}" failed: ${error.message}`),
      );
    }
    return Promise.resolve();
  }

  private async deliver(
    to: string[],
    subject: string,
    text: string,
  ): Promise<void> {
    if (!this.transport) {
      this.logger.log(
        this.production
          ? `Mail not sent (no SMTP): ${subject}`
          : `Mail to ${to.join(', ')} — ${subject}\n${text}`,
      );
      return;
    }
    // One message each: recipients don't see one another's address.
    await Promise.all(
      to.map((address) =>
        this.transport!.sendMail({
          from: this.from,
          to: address,
          subject,
          text,
        }),
      ),
    );
  }
}
