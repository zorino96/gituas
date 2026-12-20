// The upload box shown INSIDE the chat (MCP Apps, io.modelcontextprotocol/ui): an app that can render it shows a "choose a picture" button
// under get_upload_link's answer, so the person never leaves the chat for an upload page. Claude, ChatGPT and other MCP Apps hosts render it;
// any other app ignores it and keeps the link in the text. The box sends the file to gituas.com (PUT /api/mcp/upload?t=...), which stores it;
// the bytes never go to the storage host from the chat's frame, whose browser rules (CORS) only let gituas.com in. When the file is stored,
// the box tells the model the media id (ui/update-model-context) and writes it into the chat (ui/message), so the model can post it.
import { SITE_ORIGIN } from "@/lib/site/langs";

export const UPLOAD_APP_URI = "ui://gituas/upload-v1.html";
export const UPLOAD_APP_MIME = "text/html;profile=mcp-app";
/** The tool result's _meta key that carries the link's token to the box (hosts pass _meta to the box, not to the model). */
export const UPLOAD_META_KEY = "gituas/upload";

/** What a tool listing adds so a host renders the box with that tool's result. */
export const UPLOAD_APP_TOOL_META = { ui: { resourceUri: UPLOAD_APP_URI }, "openai/outputTemplate": UPLOAD_APP_URI } as const;

export const uploadAppResourceMeta = () => ({ ui: { csp: { connectDomains: [SITE_ORIGIN] }, prefersBorder: true, availableDisplayModes: ["inline"] } });

/** The whole page: no outside script, style or font, so the strict default rules of every host allow it. */
export function uploadAppHtml(origin = SITE_ORIGIN): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light dark;--fg:var(--color-text-primary,light-dark(#171717,#fafafa));--muted:var(--color-text-secondary,light-dark(#555,#aaa));--bg:var(--color-background-primary,light-dark(#fff,#1b1b1b));--line:var(--color-border-primary,light-dark(#ddd,#333));--ok:#16846e;--err:#c0392b}
*{box-sizing:border-box}html,body{margin:0;background:transparent;color:var(--fg);font-family:var(--font-sans,system-ui,sans-serif)}
.box{padding:14px;display:flex;flex-direction:column;gap:10px}
.title{font-weight:600;font-size:15px}
button{font:inherit;cursor:pointer;border:0;border-radius:10px;padding:14px;font-size:16px;font-weight:600;background:var(--ok);color:#fff;width:100%}
button.quiet{background:transparent;color:var(--fg);border:1px solid var(--line);font-weight:500;padding:10px}
button:disabled{opacity:.6;cursor:default}
.bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden}.bar i{display:block;height:100%;width:0;background:var(--ok);transition:width .2s}
.msg{font-size:14px;color:var(--muted);margin:0}.err{color:var(--err)}.done{color:var(--ok);font-weight:600}
[hidden]{display:none!important}
</style></head><body>
<div class="box" id="box">
  <div class="title" id="title">Gituas</div>
  <input id="file" type="file" hidden>
  <button id="pick" disabled>…</button>
  <button class="quiet" id="gpt" hidden></button>
  <div class="bar" id="bar" hidden><i id="fill"></i></div>
  <p class="msg" id="msg"></p>
  <button class="quiet" id="page" hidden></button>
</div>
<script>
(function(){
  var ORIGIN=${JSON.stringify(origin)};
  var W={
    en:{img:"Add a picture to Gituas",vid:"Add a video to Gituas",pickImg:"Choose a picture",pickVid:"Choose a video",wait:"Getting ready…",busy:"Uploading… ",done:"Uploaded. Media id: ",said:"I uploaded the file to Gituas. Media id: ",again:"Try again",fail:"The upload did not finish.",used:"This upload box was already used or expired. Ask for a new one.",page:"Open the upload page instead",gpt:"Choose from ChatGPT files",getting:"Getting the file from ChatGPT… "},
    ckb:{img:"وێنەیەک بنێرە بۆ گیتواس",vid:"ڤیدیۆیەک بنێرە بۆ گیتواس",pickImg:"وێنە هەڵبژێرە",pickVid:"ڤیدیۆ هەڵبژێرە",wait:"ئامادە دەبێت…",busy:"دەنێردرێت… ",done:"نێردرا. ناسنامەی فایل: ",said:"فایلەکەم نارد بۆ گیتواس. ناسنامەی فایل: ",again:"دووبارە هەوڵ بدەرەوە",fail:"ناردنەکە تەواو نەبوو.",used:"ئەم بەشە پێشتر بەکارهاتووە یان کاتی بەسەرچووە. داوای نوێ بکە.",page:"لە جیاتی ئەمە پەڕەی ناردن بکەرەوە",gpt:"لە فایلەکانی ChatGPT هەڵبژێرە",getting:"فایلەکە لە ChatGPT وەردەگیرێت… "},
    ar:{img:"أضف صورة إلى Gituas",vid:"أضف فيديو إلى Gituas",pickImg:"اختر صورة",pickVid:"اختر فيديو",wait:"جارٍ التجهيز…",busy:"جارٍ الرفع… ",done:"تم الرفع. معرّف الملف: ",said:"رفعت الملف إلى Gituas. معرّف الملف: ",again:"أعد المحاولة",fail:"لم يكتمل الرفع.",used:"تم استخدام هذا المربع أو انتهت صلاحيته. اطلب مربعاً جديداً.",page:"افتح صفحة الرفع بدلاً من ذلك",gpt:"اختر من ملفات ChatGPT",getting:"جارٍ جلب الملف من ChatGPT… "}
  };
  var w=W.en,t=null,kind="image",link=null,nextId=1,waiting={},used=false,busy=false;
  var $=function(id){return document.getElementById(id)};
  function lang(l){l=String(l||"").toLowerCase();if(/^(ckb|ku)/.test(l))return"ckb";if(/^ar/.test(l))return"ar";return"en"}
  function setLang(l){var k=lang(l);w=W[k];document.documentElement.dir=k==="en"?"ltr":"rtl";render()}
  function send(m){window.parent.postMessage(m,"*")}
  function request(method,params){var id=nextId++;send({jsonrpc:"2.0",id:id,method:method,params:params||{}});return new Promise(function(res,rej){waiting[id]=[res,rej];setTimeout(function(){if(waiting[id]){delete waiting[id];rej(new Error("timeout"))}},30000)})}
  function notify(method,params){send({jsonrpc:"2.0",method:method,params:params||{}})}
  // The box's own height: the document's would never shrink below the frame the host already gave it.
  function size(){var b=$("box");notify("ui/notifications/size-changed",{width:b.offsetWidth,height:Math.ceil(b.getBoundingClientRect().height)})}
  function render(){
    $("title").textContent=kind==="video"?w.vid:w.img;
    if(!used){$("pick").textContent=t?(kind==="video"?w.pickVid:w.pickImg):w.wait;$("pick").disabled=!t||busy}
    $("file").accept=kind==="video"?"video/mp4,video/quicktime":"image/jpeg,image/png,image/webp";
    if(link){$("page").hidden=false;$("page").textContent=w.page}
    // The ChatGPT file library button exists only where ChatGPT's own bridge offers it; every other host never sees it.
    var g=$("gpt");g.hidden=used||!hasLibrary();g.textContent=w.gpt;if(!used)g.disabled=!t||busy;
    size();
  }
  function take(r){
    if(!r)return;var m=(r._meta||{})[${JSON.stringify(UPLOAD_META_KEY)}];
    if(m&&typeof m.t==="string"){t=m.t;kind=m.kind==="video"?"video":"image";link=typeof m.link==="string"?m.link:null;render()}
  }
  function msg(text,cls){var p=$("msg");p.textContent=text;p.className="msg"+(cls?" "+cls:"");size()}
  function lock(on){busy=on;$("pick").disabled=on||!t;$("gpt").disabled=on||!t}
  // The answer of the server for a stored file (a device upload or a ChatGPT file): the box is used up, the chat is told the media id.
  function settle(status,j){
    j=j||{};
    if(status===200&&j.mediaId){
      used=true;$("pick").hidden=true;$("gpt").hidden=true;$("bar").hidden=true;$("page").hidden=true;msg(w.done+j.mediaId,"done");
      var note="The user uploaded a "+(j.kind||kind)+" to Gituas from the upload box. media_id: "+j.mediaId+". Use this media_id for the post; nothing was published yet.";
      request("ui/update-model-context",{content:[{type:"text",text:note}]}).catch(function(){});
      request("ui/message",{role:"user",content:[{type:"text",text:w.said+j.mediaId}]}).catch(function(){});
      return;
    }
    if(status===410){used=true;$("pick").hidden=true;$("gpt").hidden=true;$("bar").hidden=true;return msg(w.used,"err")}
    $("bar").hidden=true;lock(false);$("pick").textContent=w.again;msg(j.error||w.fail,"err");
  }
  function hasLibrary(){var o=window.openai;return !!(o&&typeof o.selectFiles==="function"&&typeof o.getFileDownloadUrl==="function")}
  // ChatGPT only: pick a file from the person's ChatGPT files (a picture made there too), then Gituas fetches it from the temporary address.
  function chooseFromChatGpt(){
    if(!t||!hasLibrary())return;
    var o=window.openai;lock(true);msg("");
    Promise.resolve(o.selectFiles()).then(function(r){
      var f=(Array.isArray(r)?r:(r&&r.files)||[])[0];
      if(!f){lock(false);return null}
      var id=f.fileId||f.file_id||f.id;
      if(!id)throw new Error("no id");
      msg(w.getting);
      return Promise.resolve(o.getFileDownloadUrl({fileId:id})).then(function(d){
        var url=typeof d==="string"?d:d&&(d.downloadUrl||d.download_url||d.url);
        if(!url)throw new Error("no address");
        return fetch(ORIGIN+"/api/mcp/upload",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({t:t,step:"fetch",url:url})}).then(function(res){
          return res.json().catch(function(){return{}}).then(function(j){return{status:res.status,j:j}});
        });
      });
    }).then(function(r){if(r)settle(r.status,r.j)}).catch(function(){lock(false);msg(w.fail,"err")});
  }
  function upload(file){
    lock(true);$("bar").hidden=false;$("fill").style.width="0";msg(w.busy+"0%");
    var x=new XMLHttpRequest();
    x.open("PUT",ORIGIN+"/api/mcp/upload?t="+encodeURIComponent(t));
    x.setRequestHeader("content-type",file.type||"application/octet-stream");
    x.upload.onprogress=function(e){if(e.lengthComputable){var p=Math.round(e.loaded/e.total*100);$("fill").style.width=p+"%";msg(w.busy+p+"%")}};
    x.onload=function(){var j={};try{j=JSON.parse(x.responseText)}catch(e){}settle(x.status,j)};
    x.onerror=function(){$("bar").hidden=true;lock(false);$("pick").textContent=w.again;msg(w.fail,"err")};
    x.send(file);
  }
  $("pick").onclick=function(){if(t)$("file").click()};
  $("gpt").onclick=chooseFromChatGpt;
  $("file").onchange=function(e){var f=e.target.files&&e.target.files[0];e.target.value="";if(f)upload(f)};
  $("page").onclick=function(){if(link)request("ui/open-link",{url:link}).catch(function(){})};
  window.addEventListener("message",function(e){
    var d=e.data;if(!d||d.jsonrpc!=="2.0")return;
    if(d.id!=null&&waiting[d.id]){var cb=waiting[d.id];delete waiting[d.id];return d.error?cb[1](d.error):cb[0](d.result)}
    if(d.method==="ui/notifications/tool-result")take(d.params);
    if(d.method==="ui/notifications/host-context-changed"&&d.params&&d.params.locale)setLang(d.params.locale);
  });
  // ChatGPT's own bridge gives the result as window.openai.toolResponseMetadata / toolOutput.
  function fromOpenAi(){var o=window.openai;if(o&&o.toolResponseMetadata&&!t)take({_meta:o.toolResponseMetadata});render()}
  window.addEventListener("openai:set_globals",fromOpenAi);
  setLang(navigator.language);
  request("ui/initialize",{appCapabilities:{availableDisplayModes:["inline"]},appInfo:{name:"Gituas upload",version:"1.0.0"},protocolVersion:"2026-01-26"}).then(function(r){
    var c=(r&&r.hostContext)||{};if(c.locale)setLang(c.locale);notify("ui/notifications/initialized");
  }).catch(function(){fromOpenAi()});
  fromOpenAi();
  new ResizeObserver(size).observe($("box"));
})();
</script></body></html>`;
}
