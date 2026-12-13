import constant from '../const/constant';

const safeExtension = /^\.[a-zA-Z0-9_+-]{1,255}$/;
// 旧版存储键保留最后一个点之后的原文。只为删除兼容中文、空格及空后缀。
const legacyExtension = /^\.[^./\\:%?#\p{C}\u2028\u2029]*$/u;

// 文件和系统数据可能共用同一个 KV。只认本站生成的目录、内容摘要和单个扩展名。
function matchesObjectKey(key, extension) {
	if (typeof key !== 'string') return false;
	const prefix = [constant.ATTACHMENT_PREFIX, constant.BACKGROUND_PREFIX].find(p => key.startsWith(p));
	if (!prefix) return false;
	const filename = key.slice(prefix.length);
	return /^[0-9a-f]{32}/.test(filename) && (filename.length === 32 || extension.test(filename.slice(32)));
}

export const isObjectKey = key => matchesObjectKey(key, safeExtension);
export const isDeletableObjectKey = key => matchesObjectKey(key, legacyExtension);

const fileUtils = {
	getExtFileName(filename) {
		if (typeof filename !== 'string') return '';
		const index = filename.lastIndexOf('.');
		if (index === -1) return '';
		const ext = filename.slice(index);
		// 不安全的后缀不加入对象 key，附件的原始显示名仍由邮件记录保存。
		return safeExtension.test(ext) ? ext : '';
	},

	async getBuffHash(buff) {
		const hashBuffer = await crypto.subtle.digest('SHA-256', buff);
		const hashArray = Array.from(new Uint8Array(hashBuffer));
		return hashArray.slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
	},

	base64ToDataStr(base64) {
		return base64.split(',')[1] || base64;
	},

	base64ToUint8Array(base64) {
		const binaryStr = atob(base64);
		const len = binaryStr.length;
		const bytes = new Uint8Array(len);
		for (let i = 0; i < len; i++) {
			bytes[i] = binaryStr.charCodeAt(i);
		}
		return bytes;
	},

	/**
	 * 将 Base64 数据转换为 File 对象（自动识别 MIME 类型和文件扩展名）
	 * @param {string} base64Data 带有 data: 前缀的 base64 数据
	 * @param {string} [customFilename] 可选，传入自定义文件名（不含扩展名）
	 * @returns {File} File 对象
	 */
	base64ToFile(base64Data, customFilename) {
		const match = base64Data.match(/^data:(image|jpeg|video)\/([a-zA-Z0-9.+-]+);base64,/);
		if (!match) {
			throw new Error('Invalid base64 data format');
		}

		const type = match[1]; // image 或 video
		const ext = match[2];  // jpg, png, mp4 等
		const mimeType = `${type}/${ext}`;
		const cleanBase64 = base64Data.replace(/^data:(image|jpeg|video)\/[a-zA-Z0-9.+-]+;base64,/, '');

		const byteCharacters = atob(cleanBase64);
		const byteArrays = [];

		for (let offset = 0; offset < byteCharacters.length; offset += 1024) {
			const slice = byteCharacters.slice(offset, offset + 1024);
			const byteNumbers = new Array(slice.length);
			for (let i = 0; i < slice.length; i++) {
				byteNumbers[i] = slice.charCodeAt(i);
			}
			byteArrays.push(new Uint8Array(byteNumbers));
		}

		const blob = new Blob(byteArrays, { type: mimeType });

		const filename = `${customFilename || `${type}_${Date.now()}`}.${ext}`;
		return new File([blob], filename, { type: mimeType });
	}
};


export default fileUtils;

