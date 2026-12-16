/* Local gzip payload; no fetch, XMLHttpRequest, tile server or API key. */
window.NIR_OFFLINE_READY = new Promise(function(resolve,reject){
  try {
    var source=window.NIR_OFFLINE_MAP_GZIP;
    var binary=atob(source),bytes=new Uint8Array(binary.length);
    for(var i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    window.NIR_OFFLINE_MAP=JSON.parse(fflate.strFromU8(fflate.gunzipSync(bytes)));
    delete window.NIR_OFFLINE_MAP_GZIP;
    resolve();
  } catch(error) {reject(error);}
});
