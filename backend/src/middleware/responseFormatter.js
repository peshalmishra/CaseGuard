/**
 * responseFormatter.js — Adds res.success() and res.fail() helpers
 *
 * Ensures every API response follows the standard shape:
 *   { success: boolean, data: any | null, error: string | null }
 *
 * Usage:
 *   res.success(data, statusCode?)  → { success: true,  data, error: null }
 *   res.fail(message, statusCode?)  → { success: false, data: null, error: message }
 */

function responseFormatter(req, res, next) {
  /**
   * Send a successful response.
   * @param {*} data - Payload to return (object, array, etc.)
   * @param {number} [statusCode=200] - HTTP status code
   */
  res.success = function (data = null, statusCode = 200) {
    return res.status(statusCode).json({
      success: true,
      data,
      error: null,
    });
  };

  /**
   * Send a failure response.
   * @param {string} message - Human-readable error message
   * @param {number} [statusCode=400] - HTTP status code
   */
  res.fail = function (message = "An error occurred", statusCode = 400) {
    return res.status(statusCode).json({
      success: false,
      data: null,
      error: message,
    });
  };

  next();
}

module.exports = responseFormatter;
