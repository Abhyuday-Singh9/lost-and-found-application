// validate({ body, query, params }) -> parsed values on req.valid.{body,query,params}
module.exports = function validate(schemas) {
  return (req, _res, next) => {
    try {
      req.valid = req.valid || {};
      for (const part of ['params', 'query', 'body']) {
        if (schemas[part]) req.valid[part] = schemas[part].parse(req[part]);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
};
