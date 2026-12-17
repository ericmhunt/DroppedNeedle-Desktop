function createServerUrlVerifications() {
  const attempts = new WeakMap();
  const verified = new WeakMap();

  return {
    begin(sender) {
      const attempt = (attempts.get(sender) || 0) + 1;
      attempts.set(sender, attempt);
      verified.delete(sender);
      return attempt;
    },

    record(sender, attempt, url) {
      if (attempts.get(sender) !== attempt) return false;
      verified.set(sender, { attempt, url });
      return true;
    },

    get(sender) {
      return verified.get(sender) || null;
    },

    consume(sender, verification) {
      if (!verification || verified.get(sender) !== verification) return false;
      verified.delete(sender);
      return true;
    }
  };
}

module.exports = {
  createServerUrlVerifications
};
