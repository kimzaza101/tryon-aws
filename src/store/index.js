const STORE = process.env.STORE || 'local';
module.exports = require(`./${STORE}`);
