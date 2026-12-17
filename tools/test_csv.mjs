import assert from "node:assert/strict";
import { csvPage } from "../src/csv.js";

const parse = text => csvPage(new Blob([text]));
assert.deepEqual((await parse('\uFEFFa,b,c\r\n"one, two","""Hello""",\r\n3,"line\nbreak",4')).rows,
  [["a", "b", "c"], ["one, two", '"Hello"', ""], ["3", "line\nbreak", "4"]]);
assert.deepEqual((await parse('a;b\r\n"1,2";3')).rows, [["a","b"],["1,2","3"]]);
assert.deepEqual((await parse('a\tb\n1\t2')).rows, [["a","b"],["1","2"]]);
assert.deepEqual((await parse("")).rows, []);
const long = "a".repeat(65535) + "हिन्दी";
assert.deepEqual((await parse(long + ",2")).rows, [[long,"2"]]);
const blob = new Blob(["name,value\n" + "a,1\n".repeat(100) + 'b,"2,3"']);
const first = await csvPage(blob, 0, undefined, 101);
assert.equal(first.rows.length, 101);
const second = await csvPage(blob, first.next, first.separator);
assert.deepEqual(second.rows, [["b","2,3"]]);
assert.equal(second.next, null);
console.log("CSV parsing and pagination checks passed");
