import { UAParser } from 'ua-parser-js';
const reqUtils = {
	// 会话只取边缘节点提供的单个地址，不回退到客户端可填写的转发链。
	sessionIp(c) {
		return c.req.header('CF-Connecting-IP') || '';
	},

	getIp(c) {
		return  c.req.header('CF-Connecting-IP') ||
			c.req.header('X-Forwarded-For') ||
			'Unknown';
	},

	getUserAgent(c) {
		const ua = c.req.header('user-agent') || '';
		const { browser, device, os } = new UAParser(ua).getResult();
		// Android 浏览器精简后的 UA 可能只提供占位型号 K。
		const model = os.name === 'Android' && device.model === 'K' ? '' : [device.vendor, device.model].filter(Boolean).join(' ');
		const desktop = ['Windows', 'macOS', 'Linux', 'Chrome OS'].includes(os.name);
		return {
			browser: [browser.name, browser.version].filter(Boolean).join(' '),
			os: [os.name, os.version].filter(Boolean).join(' '),
			device: model && device.type ? `${model} (${device.type})` : model || device.type || (desktop ? 'Desktop' : '')
		};
	}
}

export default reqUtils
