document.querySelector('form').onsubmit=event=>{
 event.preventDefault();
 const url=new URL(document.querySelector('input').value);
 if(url.protocol==='https:'&&!url.username&&!url.password)location.assign(url.origin);
};
