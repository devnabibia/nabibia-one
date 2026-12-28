// Preloaded with `node -r`: fills in browser features jsdom lacks.
const jsdom=require('jsdom'),Real=jsdom.JSDOM;
jsdom.JSDOM=class extends Real{constructor(html,o={}){super(html,{...o,beforeParse(w){w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLMediaElement.prototype.pause=()=>{};w.confirm=()=>true;o.beforeParse?.(w)}})}};
