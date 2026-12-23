import test from 'node:test'
import assert from 'node:assert/strict'
import {plan} from '../dist/core/index.js'

const reference='ref', epoch='e', revision='r'
function shell(text,overrides={}){
  return {id:'run',kind:'shell',text,status:'ok',complete:true,budget:320,
    focus:{intent:'diagnose',epoch,revision,target:'cart'},...overrides}
}
const crlf=lines=>lines.join('\r\n')+'\r\n'
const filler=Array.from({length:60},(_,i)=>'worker progress '+(i+1))

test('Pester 5 coloured failures keep details, including collected [0] lines',()=>{
  const lines=[...filler,
    "Running tests from 'C:\\repo\\Cart.Tests.ps1'",
    'Describing Cart.Total',
    '  [+] applies coupon 23ms (21ms|2ms)',
    '  [|] rejects expired coupon...',
    '\x1b[31m  [-] rejects expired coupon 27ms (22ms|5ms)\x1b[0m',
    '   \x1b[31m[0] Expected 120, but got 100.\x1b[0m',
    '    at <ScriptBlock>, C:\\repo\\Cart.Tests.ps1: line 12',
    'Tests completed in 79ms',
    'Tests Passed: 1, Failed: 1, Skipped: 0, Total: 2, NotRun: 0',
    ...filler]
  const p=plan(shell(crlf(lines),{focus:{intent:'diagnose',epoch,revision,target:'rejects expired coupon'}}),reference)
  assert.equal(p.action,'candidate')
  assert.ok(p.text.includes('\x1b[31m  [-] rejects expired coupon 27ms (22ms|5ms)\x1b[0m'))
  assert.ok(p.text.includes('   \x1b[31m[0] Expected 120, but got 100.\x1b[0m'))
  assert.ok(p.text.includes('at <ScriptBlock>, C:\\repo\\Cart.Tests.ps1: line 12'))
})

test('Pester minimal output can start with a result line',()=>{
  const lines=['[-] output.fails 24ms (18ms|5ms)',' Expected 2, but got 1.',' at 1 | Should -Be 2',
    '[-] output.child.fails 22ms (16ms|5ms)',' Expected 3, but got 1.','Tests completed in 331ms',...filler]
  const p=plan(shell(crlf(lines),{budget:240,focus:{intent:'diagnose',epoch,revision,target:'output.fails'}}),reference)
  assert.equal(p.action,'candidate')
  assert.ok(p.text.includes('[-] output.fails 24ms (18ms|5ms)')&&p.text.includes(' Expected 2, but got 1.'))
})

test('Pester 3 and 4 failure details stay usable',()=>{
  const lines=[...filler,
    'Describing Cart.Total',
    ' [+] applies coupon 15ms',
    ' [-] rejects expired coupon 87ms',
    '   Expected: {120}',
    '   But was:  {100}',
    '   8:     $actual | Should Be $expected',
    'Tests completed in 405ms',
    'Passed: 1 Failed: 1 Skipped: 0 Pending: 0 Inconclusive: 0',
    ...filler]
  const p=plan(shell(crlf(lines),{budget:260,focus:{intent:'diagnose',epoch,revision,target:'rejects expired coupon'}}),reference)
  assert.equal(p.action,'candidate')
  assert.ok(p.text.includes('   Expected: {120}')&&p.text.includes('   But was:  {100}'))
})

test('Pester tags and Windows file paths focus correctly',()=>{
  const tags=[...filler,
    "Running tests from 'C:\\repo\\Tests.ps1'",
    '  [+] returns all planets [Tags: Fast] 34ms',
    '  [-] fails [Tags: Fast] 22ms',
    '    Expected 2, but got 1.',
    'Tests completed in 56ms',
    ...filler]
  const tagged=plan(shell(crlf(tags),{focus:{intent:'diagnose',epoch,revision,target:'fails'}}),reference)
  assert.equal(tagged.action,'candidate')
  assert.ok(tagged.text.includes('[-] fails [Tags: Fast] 22ms'))

  const fileLines=[...filler,
    '[+] C:\\repo\\Tests.ps1 1.05s (950ms|100ms)',
    'Tests completed in 1.05s',
    ...filler]
  for(const target of ['Tests.ps1','C:/repo/Tests.ps1','c:/repo/Tests.ps1',
    'C:/REPO/tests.ps1','repo\\Tests.ps1','REPO/Tests.ps1']){
    const file=plan(shell(crlf(fileLines),{budget:200,focus:{intent:'diagnose',epoch,revision,target}}),reference)
    assert.equal(file.action,'candidate')
    assert.ok(file.text.includes('[+] C:\\repo\\Tests.ps1 1.05s (950ms|100ms)'))
  }
})

test('8-bit C1 CSI and OSC sequences are ignored for matching and kept in output',()=>{
  const line='[-] rejects expired coupon 27ms (22ms|5ms)'
  const heads=[
    '\x9b31m'+line+'\x9b0m',
    '\x9d8;;https://example.test\x9c'+line+'\x9d8;;\x9c',
    '\x1b]8;;https://example.test\x9c'+line+'\x1b]8;;\x9c'
  ]
  for(const head of heads){
    const p=plan(shell(crlf([...filler,head,'   Expected: 120','   But was:  100','Tests completed in 79ms',...filler]),
      {budget:400,focus:{intent:'diagnose',epoch,revision,target:'rejects expired coupon'}}),reference)
    assert.equal(p.action,'candidate')
    assert.ok(p.text.includes(head))
  }
})

test('UTF-8 BOM and ANSI colour codes are ignored for matching but kept in output',()=>{
  const lines=['\uFEFF\x1b[31mFAILED cart\x1b[0m',' Expected: A',' Received: B',...filler]
  const p=plan(shell(crlf(lines),{budget:300,focus:{intent:'diagnose',epoch,revision,target:'cart'}}),reference)
  assert.equal(p.action,'candidate')
  assert.ok(p.text.includes('\uFEFF\x1b[31mFAILED cart\x1b[0m'))
  assert.ok(p.text.includes(' Expected: A')&&p.text.includes(' Received: B'))
})

test('Markdown files with a BOM and CRLF keep their sections',()=>{
  const text='\uFEFF# Local notes\r\nOverview\r\n## Background\r\n'+'draft\r\n'.repeat(800)+
    '## License terms\r\nMIT\r\nKeep copyright.\r\n'
  const p=plan({id:'docs',kind:'markdown',text,status:'ok',complete:true,budget:400,
    focus:{intent:'diagnose',epoch,revision,target:'License terms'}},reference)
  assert.equal(p.action,'candidate')
  assert.ok(p.text.includes('Overview')&&p.text.includes('## License terms')&&p.text.includes('Keep copyright.'))
  assert.ok(!p.text.includes('draft'))
})

test('bracket and JSON guards still fail open outside Pester',()=>{
  const json='[\n'+'x'.repeat(1000)
  assert.equal(plan(shell(json,{budget:200}),reference).reason,'unsupported')
  const mixed=crlf(['FAILED cart',' Expected: A',' Received: B','   [0] not a Pester detail',...filler])
  assert.equal(plan(shell(mixed,{budget:300}),reference).reason,'mixed_content')
})
