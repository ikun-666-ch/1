import {cp,mkdir,rm,access,readFile,writeFile} from 'node:fs/promises';
await rm('dist',{recursive:true,force:true});
await mkdir('dist',{recursive:true});
await cp('admin','dist',{recursive:true});
// The static preview intentionally runs its independent demo; the JAR serves unmodified admin/index.html.
for(const page of ['index.html','rider.html','customer.html']) {
  const index = await readFile('dist/'+page,'utf8');
  await writeFile('dist/'+page,index.replace('<head>','<head>\n<meta name="qinghe-mode" content="static-preview">'));
}
for(const file of ['docs/results/campus_map.json','docs/results/simulation.json','docs/results/route_demo.json','docs/figures/simulation_comparison.png','docs/figures/route_insertion.png']){
  try{await access(file);}catch{continue;}
  await mkdir('dist/generated',{recursive:true});
  await cp(file,'dist/generated/'+file.split('/').at(-1));
}
console.log('Built static administrator app → dist/ (computed artifacts included when available)');
