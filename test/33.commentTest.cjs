'use strict';
// Mocked tests: no Cityworks instance is contacted.
var assert = require('chai').assert;
const cw4 = require('../dist/index.js');
const { createMock } = require('./mockCityworks');

describe('[Comment::get] mocked test', () => {
  const mock = createMock(cw4.Cityworks);

  it('should resolve the comments for a single SID', async () => {
    mock.on('Ams/Comment/ByActivitySids', () => ({12: [{CommentId: 1, Comments: 'one'}]}));
    const comments = await cw4.request.comment.get([12]);
    assert.deepEqual(comments, [{CommentId: 1, Comments: 'one'}]);
  });

  it('should resolve the comment collection for multiple SIDs', async () => {
    const value = {12: [{CommentId: 1}], 13: [{CommentId: 2}]};
    mock.on('Ams/Comment/ByActivitySids', () => value);
    const comments = await cw4.request.comment.get([12, 13]);
    assert.deepEqual(comments, value);
  });

  it('should reject when the API request fails', async () => {
    const apiError = {Code: 2, Message: 'Comment lookup failed'};
    mock.onError('Ams/Comment/ByActivitySids', apiError);
    let caught;
    try {
      await cw4.request.comment.get([12]);
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, apiError);
  });

  for (const sids of [undefined, null]) {
    it(`should reject without calling the API when sids is ${sids}`, async () => {
      let caught;
      try {
        await cw4.request.comment.get(sids);
      } catch (error) {
        caught = error;
      }
      assert.isDefined(caught);
      assert.equal(caught.Code, 2);
      assert.deepEqual(mock.callsTo('Ams/Comment/ByActivitySids'), []);
    });
  }
});
