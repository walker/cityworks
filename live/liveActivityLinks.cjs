'use strict';
require('dotenv').config({quiet: true, debug: false});
const assert = require('chai').assert;
const fs = require('fs');
const path = require('path');
const cw = require('../dist/index.js');

describe('[Live ActivityLink] scratch links and recorded contracts', function() {
  this.timeout(60000);
  const endpoints = ['Add', 'ByActivitySids', 'CloneByActivitySid', 'Delete', 'Remove'];
  const owned = new Set();
  const baseline = new Map();
  const observed = [];
  const caseMode = !!(process.env.CW_LIVE_ACTIVITYLINK_CASE_SOURCE_ID || process.env.CW_LIVE_ACTIVITYLINK_CASE_DEST_ID);
  let fixtures;
  let source;
  let destination;
  let inspection;
  let workOrders;
  let originalRunRequest;
  let contracts;
  let added;
  let cloned;
  const read = fixture => cw.activity_link.get(fixture.type, [fixture.id]);
  const sorted = links => [...links].sort((a, b) => a.ActivityLinkId - b.ActivityLinkId);
  const matches = (link, fixture) => link.SourceType === cw.activity_link.activityTypes.get(fixture.type) && link.SourceSid === fixture.id &&
    link.DestType === 2 && link.DestSid === inspection.id && link.LinkType === 2;
  const fixture = (type, name) => {
    const id = Number(process.env[name]);
    assert.isTrue(Number.isSafeInteger(id) && id > 0, name + ' must be a positive integer');
    return {type, id, key: type + ':' + id};
  };

  before(async function() {
    if(process.env.CW_LIVE_ACTIVITYLINK_WRITE !== '1') {
      console.log('\n  Skipped: set CW_LIVE_ACTIVITYLINK_WRITE=1 with designated scratch fixtures');
      this.skip();
    }
    const missing = ['cwdomain', 'cwlogin', 'cwpassword'].filter(key => !process.env[key]);
    if(missing.length) throw new Error('Missing live settings: ' + missing.join(', '));
    workOrders = [fixture('workorder', 'CW_LIVE_ACTIVITYLINK_SOURCE_WO_SID'), fixture('workorder', 'CW_LIVE_ACTIVITYLINK_DEST_WO_SID')];
    assert.notStrictEqual(workOrders[0].id, workOrders[1].id);
    source = caseMode ? fixture('case', 'CW_LIVE_ACTIVITYLINK_CASE_SOURCE_ID') : workOrders[0];
    destination = caseMode ? fixture('case', 'CW_LIVE_ACTIVITYLINK_CASE_DEST_ID') : workOrders[1];
    inspection = fixture('inspection', 'CW_LIVE_ACTIVITYLINK_INSPECTION_ID');
    fixtures = [source, destination, inspection, fixture('request', 'CW_LIVE_ACTIVITYLINK_REQUEST_ID')];
    if(caseMode) fixtures.push(...workOrders);
    assert.notStrictEqual(source.id, destination.id);
    contracts = JSON.parse(fs.readFileSync(path.join(__dirname, 'contracts.json'), 'utf8')).endpoints;
    for(const endpoint of endpoints) {
      assert.isArray(contracts['General/ActivityLink/' + endpoint], 'Record mocks with npm run contracts before live verification');
    }
    cw.Cityworks.configure(process.env.cwdomain, {path: process.env.cwpath || 'cityworks', version: Number(process.env.cwversion || 23)});
    await cw.Cityworks.authenticate(process.env.cwlogin, process.env.cwpassword);
    for(const entry of fixtures) {
      const record = await (entry.type === 'case' ? cw.briefcase : cw[entry.type]).getById(entry.id);
      const label = entry.type === 'case' ? record.CaseName : record.Text1;
      assert.isString(label);
      assert.isTrue(label.startsWith('Cityworks wrapper ' + entry.type + ' write test ') ||
        (entry.type === 'case' && label.startsWith('CW wrapper staging test ')), 'Only labelled scratch records may be used');
      baseline.set(entry.key, sorted(await read(entry)));
    }
    assert.isEmpty(baseline.get(source.key), 'Cloning must not copy pre-existing source links');
    assert.isFalse(baseline.get(destination.key).some(link => matches(link, destination)), 'Do not remove a pre-existing matching destination link');
    originalRunRequest = cw.Cityworks.runRequest;
    cw.Cityworks.runRequest = async function(endpoint, data, file) {
      const response = await originalRunRequest.call(this, endpoint, data, file);
      if(endpoint.startsWith('General/ActivityLink/')) {
        const value = response === true ? true : response && response.Value;
        const sample = Array.isArray(value) ? value[0] : value;
        observed.push({
          endpoint, signature: Object.keys(data).sort().join(','),
          type: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
          keys: sample && typeof sample === 'object' ? Object.keys(sample).sort() : []
        });
      }
      return response;
    };
  });

  after(async function() {
    if(!originalRunRequest) return;
    cw.Cityworks.runRequest = originalRunRequest;
    const failures = [];
    for(const id of owned) {
      try {
        await cw.Cityworks.runRequest('General/ActivityLink/Delete', {ActivityLinkId: id});
      } catch(error) {
        failures.push(new Error('Could not clean up test ActivityLinkId ' + id, {cause: error}));
      }
    }
    if(failures.length) throw new AggregateError(failures, 'ActivityLink cleanup failed');
    for(const entry of fixtures) {
      assert.deepEqual(sorted(await read(entry)), baseline.get(entry.key), 'Restore the complete link baseline for ' + entry.key);
    }
    console.log('\n  All scratch link baselines restored; activity records retained');
    for(const result of observed) {
      const entry = contracts[result.endpoint].find(entry => entry.signature === result.signature);
      assert.isDefined(entry, 'Missing payload contract: ' + result.endpoint + ' {' + result.signature + '}');
      assert.strictEqual(result.type, entry.expected.type, result.endpoint + ' response type must match its recorded contract');
      if(result.keys.length) {
        assert.isTrue(entry.expected.keys.every(key => result.keys.includes(key)), result.endpoint + ' must contain all recorded response keys');
      }
    }
    for(const endpoint of endpoints) {
      assert.isTrue(observed.some(result => result.endpoint === 'General/ActivityLink/' + endpoint), 'Verify every ActivityLink endpoint contract');
    }
    console.log('  All 5 ActivityLink endpoint contracts matched live responses');
  });

  it('adds a related link using a numeric activity SID and reads it back', async () => {
    added = await cw.activity_link.add(source.type, source.id, 'inspection', inspection.id);
    assert.isTrue(Number.isSafeInteger(added.ActivityLinkId) && added.ActivityLinkId > 0);
    owned.add(added.ActivityLinkId);
    assert.isTrue(matches(added, source));
    assert.isTrue((await read(source)).some(link => link.ActivityLinkId === added.ActivityLinkId));
    console.log('\n  Test ActivityLinkId: ' + added.ActivityLinkId);
  });

  it('gets populated links from both activities and an unchanged request baseline', async () => {
    assert.isDefined(added);
    for(const entry of [source, inspection]) {
      const found = (await read(entry)).find(link => link.ActivityLinkId === added.ActivityLinkId);
      assert.deepEqual(found, added);
      assert.strictEqual(found.SourceType, cw.activity_link.activityTypes.get(source.type));
      assert.strictEqual(found.DestType, 2);
      assert.strictEqual(found.LinkType, 2);
    }
    const request = fixtures.find(entry => entry.type === 'request');
    assert.deepEqual(sorted(await read(request)), baseline.get(request.key));
  });

  it('clones only the test source link onto the destination activity', async () => {
    assert.isDefined(added);
    const sourceLinks = await read(source);
    assert.lengthOf(sourceLinks, 1, 'Do not clone links added by another process');
    assert.strictEqual(sourceLinks[0].ActivityLinkId, added.ActivityLinkId);
    const result = await cw.activity_link.clone(source.type, source.id, destination.type, destination.id);
    const previousIds = new Set(baseline.get(destination.key).map(link => link.ActivityLinkId));
    const copies = (await read(destination)).filter(link => !previousIds.has(link.ActivityLinkId) && matches(link, destination));
    for(const link of copies) owned.add(link.ActivityLinkId);
    assert.lengthOf(copies, 1);
    cloned = copies[0];
    assert.isArray(result);
    assert.deepEqual(result, copies);
    assert.notStrictEqual(cloned.ActivityLinkId, added.ActivityLinkId);
    assert.isTrue((await read(source)).some(link => link.ActivityLinkId === added.ActivityLinkId));
    console.log('\n  Cloned test ActivityLinkId: ' + cloned.ActivityLinkId);
  });

  it('deletes only the original test link by ID and preserves its clone', async () => {
    assert.isDefined(added);
    assert.isDefined(cloned);
    assert.isTrue(await cw.activity_link.delete(added.ActivityLinkId));
    assert.deepEqual(sorted(await read(source)), baseline.get(source.key));
    owned.delete(added.ActivityLinkId);
    assert.isTrue((await read(destination)).some(link => link.ActivityLinkId === cloned.ActivityLinkId));
  });

  it('removes only the cloned related link by its exact activity tuple', async () => {
    assert.isDefined(cloned);
    const matching = (await read(destination)).filter(link => matches(link, destination));
    assert.lengthOf(matching, 1, 'Do not remove a concurrently added matching link');
    assert.strictEqual(matching[0].ActivityLinkId, cloned.ActivityLinkId);
    assert.isTrue(await cw.activity_link.remove(destination.type, destination.id, 'inspection', inspection.id));
    assert.deepEqual(sorted(await read(destination)), baseline.get(destination.key));
    owned.delete(cloned.ActivityLinkId);
  });

  if(caseMode) {
    it('links Cases with requests, inspections, work orders, and another Case without changing existing links', async () => {
      const request = fixtures.find(entry => entry.type === 'request');
      const pairs = [];
      for(const other of [request, inspection, workOrders[0]]) {
        pairs.push([source, other], [other, source]);
      }
      pairs.push([source, destination]);
      for(const [from, to] of pairs) {
        const expected = {
          SourceType: cw.activity_link.activityTypes.get(from.type), SourceSid: from.id,
          DestType: cw.activity_link.activityTypes.get(to.type), DestSid: to.id, LinkType: 2
        };
        const matchesPair = link => Object.keys(expected).every(key => link[key] === expected[key]);
        assert.isFalse((await read(from)).some(matchesPair), 'Do not remove a pre-existing matching link');
        const link = await cw.activity_link.add(from.type, from.id, to.type, to.id);
        assert.isTrue(Number.isSafeInteger(link.ActivityLinkId) && link.ActivityLinkId > 0);
        owned.add(link.ActivityLinkId);
        assert.isTrue(matchesPair(link));
        for(const entry of [from, to]) {
          assert.deepEqual((await read(entry)).find(record => record.ActivityLinkId === link.ActivityLinkId), link);
        }
        const matching = (await read(from)).filter(matchesPair);
        assert.lengthOf(matching, 1, 'Do not remove a concurrently added matching link');
        assert.strictEqual(matching[0].ActivityLinkId, link.ActivityLinkId);
        assert.isTrue(await cw.activity_link.remove(from.type, from.id, to.type, to.id));
        for(const entry of [from, to]) {
          assert.isFalse((await read(entry)).some(record => record.ActivityLinkId === link.ActivityLinkId));
        }
        owned.delete(link.ActivityLinkId);
        console.log('  Verified related link: ' + from.key + ' -> ' + to.key);
      }
    });
  }
});
