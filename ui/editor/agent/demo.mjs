import {makeExample, withEditor} from './client.mjs';

const {document} = await withEditor(makeExample);
console.log(JSON.stringify(document));
