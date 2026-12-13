import constant from './constant';

const KvConst = {
	// 切换会话代次时不继承旧 KV 中的令牌、设备信息和历史口令字段。
	AUTH_INFO: `auth-v${constant.AUTH_GEN}-uid:`,
	SETTING: 'setting:',
	SEND_DAY_COUNT: 'send_day_count:',
	ANALYSIS_ECHARTS: 'analysis_echarts:',
}

export default KvConst;
