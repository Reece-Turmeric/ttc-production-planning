import {describe,it,expect} from 'vitest';
import {parseImportCsv} from '../src/domain/importPreview';
describe('Unleashed staging CSV',()=>{
 it('preserves codes and quoted commas, newlines and quotes',()=>expect(parseImportCsv('\uFEFFCode,Description\r\n001,"A, B\n""C"""').rows).toEqual([['001','A, B\n"C"']]));
 it('rejects duplicate headers',()=>expect(()=>parseImportCsv('Code,code\n1,2')).toThrow());
 it('rejects malformed rows',()=>expect(()=>parseImportCsv('A,B\n1')).toThrow());
 it('rejects unclosed quotes',()=>expect(()=>parseImportCsv('A\n"bad')).toThrow());
 it('accepts semicolon exports',()=>expect(parseImportCsv('A;B\n1;2',';').rows).toEqual([['1','2']]));
});
