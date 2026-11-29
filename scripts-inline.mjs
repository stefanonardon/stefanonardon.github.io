// Crea un unico file HTML (contenuto della pagina) da dist-artifact
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const dir = 'dist-artifact/assets/';
const files = readdirSync(dir);
const css = files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(dir + f, 'utf8')).join('\n');
const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(dir + f, 'utf8')).join('\n');
const out = `<title>Albero di famiglia</title>
<meta name="theme-color" content="#5b7a4a">
<style>${css}</style>
<div id="root"></div>
<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>
`;
writeFileSync(process.argv[2], out);
console.log('bytes', out.length, 'js files', files.filter((f) => f.endsWith('.js')).length);
