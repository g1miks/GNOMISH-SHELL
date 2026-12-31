// One slow job at a time, and only the newest wish: whatever is asked for while the job runs replaces what was
// asked before and is done next. run(value, done) starts it and calls done() once it is over.
module.exports = function makeLatest(run) {
  let busy = false, waiting = false, wish;
  const next = () => {
    if (!waiting) { busy = false; return; }
    waiting = false;
    busy = true;
    run(wish, next);
  };
  return (value) => { wish = value; waiting = true; if (!busy) next(); };
};
