// Safety net. Numora's real service worker is /sw.js (it handles installing the
// app and also loads OneSignal). If OneSignal is ever set up to look for its
// default file name, this loads the same OneSignal code so push still works.
importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
