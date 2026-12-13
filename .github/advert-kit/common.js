const $=id=>document.getElementById(id);
const cl=x=>Math.max(0,Math.min(1,x));
const e=x=>1-Math.pow(1-cl(x),3);
const back=x=>{x=cl(x);const c=1.7;return 1+(c+1)*Math.pow(x-1,3)+c*Math.pow(x-1,2)};
const seg=(t,a,b)=>(t-a)/(b-a);
// fade+rise in at a, out at b
function inout(id,t,a,b,dy=80){const k=e(seg(t,a,a+.4))*(b?1-e(seg(t,b,b+.3)):1);const el=$(id);el.style.opacity=k;el.style.transform=`translateY(${(1-e(seg(t,a,a+.4)))*dy}px)`;return k}
function pop(id,t,a,b,rot=0){const s=back(seg(t,a,a+.4));const o=cl(seg(t,a,a+.1))*(b?1-e(seg(t,b,b+.3)):1);const el=$(id);el.style.opacity=o;el.style.transform=`rotate(${rot}deg) scale(${s})`}
