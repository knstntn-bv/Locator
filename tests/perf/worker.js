import { parseImportPatches } from '../../src/incremental-import.ts';
onmessage=({data})=>{
  try { postMessage(parseImportPatches(data)); }
  catch(e){ postMessage(e.message); }
};
