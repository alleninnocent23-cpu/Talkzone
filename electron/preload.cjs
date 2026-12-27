'use strict';

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('vibechatDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
}));
