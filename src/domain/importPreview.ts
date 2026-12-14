// Source-neutral staging only. Never changes operational configuration.
export const importKinds = ['Product list','Bill of materials','Stock on hand','Outstanding purchase orders'] as const;
export type ImportKind = typeof importKinds[number];
export const requiredFields: Record<ImportKind, readonly string[]> = {
 'Product list':['Product code','Description','Unit'],
 'Bill of materials':['Parent product code','Component code','Quantity','Unit','Assembly output quantity'],
 'Stock on hand':['Product code','Warehouse','Quantity','Unit'],
 'Outstanding purchase orders':['PO reference','Product code','Outstanding quantity','Unit','Expected date'],
};
export function parseImportCsv(input:string, separator= ','):{headers:string[];rows:string[][]} {
 if(![',',';','\t'].includes(separator)) throw Error('Unsupported delimiter');
 const text=input.replace(/^\uFEFF/,''); const rows:string[][]=[]; let row:string[]=[], field='', quoted=false, closed=false;
 const push=()=>{row.push(field);field='';closed=false};
 const end=()=>{push();if(row.some(v=>v.trim()!==''))rows.push(row);row=[]};
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++}else{quoted=false;closed=true}}else field+=c;continue}
 if(c===separator){push();continue}if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;end();continue}
 if(closed)throw Error('Unexpected character after quoted field');if(c==='"'){if(field)throw Error('Unexpected quote');quoted=true}else field+=c;
 }if(quoted)throw Error('Unclosed quoted field');end();const headers=rows.shift()?.map(v=>v.trim())??[];
 if(!headers.length||headers.some(v=>!v)||new Set(headers.map(v=>v.toLowerCase())).size!==headers.length)throw Error('Missing or duplicate headers');
 if(rows.some(r=>r.length!==headers.length))throw Error('Rows have inconsistent column counts');return {headers,rows};
}
