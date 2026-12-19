// A helper process can inherit a pipe even when the test browser has exited.
// Release our end only after that exact test child has exited. Await Puppeteer
// shutdown normally so test assertions and shutdown errors still propagate.
module.exports = async function close(browser) {
 const child=browser.process();
 function releasePipes(){for(const stream of child.stdio)stream?.destroy()}
 if(child){
  if(child.exitCode!==null||child.signalCode!==null)releasePipes();
  else child.once('exit',releasePipes);
 }
 await browser.close();
};
