function temporaryImage(uri, format) {
  const match = typeof uri === 'string' && uri.match(/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/);
  if (!match || match[1] !== format) return Promise.reject(new Error('图片格式异常'));
  const path = wx.env.USER_DATA_PATH + '/order-media-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + format;
  return new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
    filePath: path, data: match[2], encoding: 'base64',
    success: () => resolve(path), fail: () => reject(new Error('无法读取图片，请重试'))
  }));
}

function removeImage(path) {
  if (path) wx.getFileSystemManager().unlink({ filePath: path, fail() {} });
}

module.exports = { temporaryImage, removeImage };
