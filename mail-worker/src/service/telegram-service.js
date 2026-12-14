import settingService from './setting-service';
import { activeMediaMail, openMedia, telegramPreviewUrl } from '../security/mail-media';
import emailMsgTemplate from '../template/email-msg';
import emailTextTemplate from '../template/email-text';
import emailHtmlTemplate from '../template/email-html';
import domainUtils from "../utils/domain-uitls";
import proxyService from './proxy-service';

const telegramService = {

	async getEmailContent(c, { token }, nonce) {
		const grant = await openMedia(c.env, 'telegram', token);
		if (!grant) return null;
		const mail = await activeMediaMail(c.env, grant, true);
		if (!mail) return null;
		if (!mail.content) return emailTextTemplate(mail.text || '');
		const html = await proxyService.rewriteHtml(c, mail, grant.expiresAt);
		return emailHtmlTemplate(html, nonce);
	},

	async sendEmailToBot(c, email) {
		const { tgChatId } = await settingService.query(c);
		await this.sendEmailToChats(c, email, tgChatId.split(','));
	},

	/** 把一封邮件推送到指定的若干 Chat；返回 Telegram 拒绝投递（如用户屏蔽了机器人）的 Chat ID */
	async sendEmailToChats(c, email, tgChatIds) {

		const { tgBotToken, customDomain, tgMsgTo, tgMsgFrom, tgMsgText, tgPreviewMinutes } = await settingService.query(c);
		const forbidden = [];

		const webAppUrl = await telegramPreviewUrl(c, domainUtils.toOssDomain(customDomain), email, tgPreviewMinutes);
		const inlineKeyboard = webAppUrl ? [[{ text: 'View', web_app: { url: webAppUrl } }]] : [];

		if (email.code) {
			inlineKeyboard.push([
				{
					text: email.code,
					copy_text: { text: email.code }
				}
			]);
		}

		await Promise.all(tgChatIds.map(async chatId => {
			try {
				const res = await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({
						chat_id: chatId,
						parse_mode: 'HTML',
						text: emailMsgTemplate(email, tgMsgTo, tgMsgFrom, tgMsgText),
						reply_markup: {
							inline_keyboard: inlineKeyboard
						}
					})
				});
				if (!res.ok) {
					if (res.status === 403) forbidden.push(chatId);
					console.error(`转发 Telegram 失败 status: ${res.status} response: ${await res.text()}`);
				}
			} catch (e) {
				console.error(`转发 Telegram 失败:`, e.message);
			}
		}));

		return forbidden;
	}

}

export default telegramService
