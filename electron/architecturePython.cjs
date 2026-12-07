// Batch Python's own parser. -I -S avoids importing anything from the project.
const { spawnSync } = require('node:child_process');
const script = `
import ast,json,sys
entries=json.load(sys.stdin)
out=[]
for text in entries:
    rows=[]
    try: tree=ast.parse(text)
    except (SyntaxError,ValueError): tree=None
    for node in ast.walk(tree) if tree else []:
        if isinstance(node,ast.Import):
            for alias in node.names: rows.append([alias.name,0,None,node.lineno])
        elif isinstance(node,ast.ImportFrom):
            for alias in node.names: rows.append([node.module or '',node.level,alias.name,node.lineno])
    out.append(rows)
json.dump(out,sys.stdout)
`;
module.exports = function parsePython(entries) {
  const result = spawnSync('python3',['-I','-S','-c',script],{
    input:JSON.stringify(entries.map(entry=>entry.text)),encoding:'utf8',timeout:10000,maxBuffer:16*1024*1024,
  });
  if(result.status!==0) return new Map();
  return new Map(JSON.parse(result.stdout).map((rows,i)=>[entries[i],rows]));
};
