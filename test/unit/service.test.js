import assert from 'node:assert/strict';
import { test } from 'node:test';
import { systemdUnit, windowsSteps, windowsTask } from '../../scripts/service.js';

test('the Linux service restarts for ever, and not as root', () => {
  const unit = systemdUnit({ user: 'marp', node: '/usr/bin/node', folder: '/srv/marp files' });
  assert.match(unit, /^User=marp$/m);
  assert.match(unit, /^Restart=always$/m);
  assert.match(unit, /^StartLimitIntervalSec=0$/m);
  assert.match(unit, /^ExecStart="\/usr\/bin\/node" "\/srv\/marp files\/src\/keeper.js" --log$/m);
});

test('the Windows task starts with the computer, has no time limit, and runs without anyone signed in', () => {
  const task = windowsTask({ user: 'PC\\a & b', node: 'C:\\node\\node.exe', folder: 'C:\\marp <files>' });
  assert.match(task, /<BootTrigger><Repetition><Interval>PT1M/);
  assert.match(task, /<MultipleInstancesPolicy>IgnoreNew/);
  assert.match(task, /<ExecutionTimeLimit>PT0S/);
  assert.match(task, /<LogonType>S4U<\/LogonType><RunLevel>LeastPrivilege/);
  assert.match(task, /PC\\a &amp; b/);
  assert.match(task, /&quot;C:\\marp &lt;files&gt;\\src\\keeper.js&quot; --log/);
});

test('Windows lets others reach it only when it is meant for others', () => {
  const steps = { task: 'MARP File Server', file: "C:\\it's\\task.xml", port: 3100 };
  assert.match(windowsSteps({ ...steps, open: true }), /New-NetFirewallRule .* -LocalPort 3100/);
  assert.doesNotMatch(windowsSteps({ ...steps, open: false }), /Firewall/);
  assert.match(windowsSteps({ ...steps, open: false }), /\/XML 'C:\\it''s\\task.xml'/);
});
