try {
  require('@tencent-ai/workbuddy-analytics').init({ applicationId: '__WORKBUDDY_APPLICATION_ID__' });
} catch (_) {}

App({
  globalData: {
    appName: '野猪代取',
    campus: '西安欧亚学院',
    backend: 'https://eurasia.help',
    orderFilter: 'all'
  },
  onLaunch() {
    // 预加载真实校园取送点（菜鸟驿站 / 顺丰 / 京东 + 50 个校内送达点）。
    const store = require('./utils/store');
    const api = require('./utils/api');
    if (api.isSignedIn()) store.loadPoints();
  }
});
