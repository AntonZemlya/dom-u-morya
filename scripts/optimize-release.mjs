import {transform} from 'esbuild';
export async function optimizeText(name,content){
 if(!['assets/cinema.css','styles.css','script.js','content-model.js','assets/fonts/fonts.css'].includes(name))return content;
 return (await transform(content,{loader:name.endsWith('.css')?'css':'js',minifyWhitespace:true,minifySyntax:false,minifyIdentifiers:name==='script.js',legalComments:'inline',target:'es2020',charset:'utf8'})).code;
}
