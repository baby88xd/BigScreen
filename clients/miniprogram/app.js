App({
  globalData: {
    baseUrl: '',
  },

  onLaunch() {
    const cfg = require('./utils/config');
    this.globalData.baseUrl = String(cfg.BASE_URL || '').replace(/\/+$/, '');
  },
});
