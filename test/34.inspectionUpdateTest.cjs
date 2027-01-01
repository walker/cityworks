'use strict';
// Mocked tests: no Cityworks instance is contacted.
var assert = require('chai').assert;
const cw4 = require('../dist/index.js');
const { createMock } = require('./mockCityworks');

describe('[Inspection::update] mocked test', () => {
  const mock = createMock(cw4.Cityworks);

  it('should resolve the updated inspection', async () => {
    const updatedInspection = {InspectionId: 1, Status: 'CLOSED'};
    mock.on('Ams/Inspection/Update', () => updatedInspection);
    const inspection = await cw4.inspection.update({InspectionId: 1});
    assert.deepEqual(inspection, updatedInspection);
  });

  it('should reject when the API request fails', async () => {
    const apiError = {Code: 2, Message: 'Inspection update failed'};
    mock.onError('Ams/Inspection/Update', apiError);
    let caught;
    try {
      await cw4.inspection.update({InspectionId: 1});
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, apiError);
  });

  it('should reject without calling the API when InspectionId is missing', async () => {
    let caught;
    try {
      await cw4.inspection.update({Status: 'CLOSED'});
    } catch (error) {
      caught = error;
    }
    assert.isDefined(caught);
    assert.equal(caught.Code, 1);
    assert.deepEqual(mock.callsTo('Ams/Inspection/Update'), []);
  });
});
