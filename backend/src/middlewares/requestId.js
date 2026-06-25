'use strict';

const crypto = require('crypto');
const logger = require('../utils/logger');

const HEADER = 'x-request-id';
// Sanity-check për header-in inbound: lejojmë vetëm chars të sigurta në një
// gjatësi të arsyeshme. Çdo gjë tjetër → gjenerojmë id të ri.
const VALID = /^[A-Za-z0-9_-]{8,128}$/;

function requestId(req, res, next) {
  const incoming = req.get(HEADER);
  const id = (typeof incoming === 'string' && VALID.test(incoming))
    ? incoming
    : crypto.randomUUID();

  req.id = id;
  res.setHeader(HEADER, id);
  // Child logger trashëgon requestId te çdo log i bërë me req.log.*.
  req.log = logger.child({ requestId: id });
  next();
}

module.exports = requestId;
