/* eslint-disable @typescript-eslint/no-require-imports -- isolated server-action regression tests */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.join(__dirname, "..");

function fixture({ ip = "203.0.113.10" } = {}) {
  const sent = [];
  const cache = new Map();
  const mocks = {
    "next/headers": {
      headers: async () => ({
        get: name => name.toLowerCase() === "x-forwarded-for" ? ip : null,
      }),
    },
    "@/lib/email/smtp": {
      createSmtpTransport: () => ({
        sendMail: async message => {
          sent.push(message);
          return { messageId: `mock-${sent.length}` };
        },
      }),
    },
  };

  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const loaded = { exports: {} };
    cache.set(file, loaded);
    vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, {
      console: { error: () => {} },
      process: { env: { SMTP_EMAIL: "test@example.invalid" } },
    })(id => {
      if (id === "zod") return require("zod");
      if (id === "./contact-form-protection") return load("lib/actions/contact-form-protection.ts");
      if (!Object.hasOwn(mocks, id)) throw Error(`Unexpected dependency: ${id}`);
      return mocks[id];
    }, loaded, loaded.exports);
    return loaded.exports;
  }

  function form(overrides = {}) {
    const result = new FormData();
    for (const [key, value] of Object.entries({
      name: "Игорь",
      phone: "+79180000000",
      email: "owner@example.com",
      address: "Сочи, Тестовая улица, 1",
      consent: "on",
      website: "",
      formStartedAt: String(Date.now() - 5000),
      ...overrides,
    })) result.set(key, value);
    return result;
  }

  return {
    sent,
    form,
    runService: input => load("lib/actions/contact-forms.ts").submitServiceRequest({ success: false }, input),
    runTraining: input => load("lib/actions/contact-forms.ts").submitTrainingRequest({ success: false }, input),
  };
}

test("valid service and training requests send owner and acknowledgement emails", async () => {
  const service = fixture();
  assert.deepEqual({ ...await service.runService(service.form()) }, { success: true });
  assert.equal(service.sent.length, 2);
  assert.equal(service.sent[0].subject, "Заявка на сервисное обслуживание");
  assert.equal(service.sent[1].to, "owner@example.com");

  const training = fixture();
  assert.deepEqual({ ...await training.runTraining(training.form()) }, { success: true });
  assert.equal(training.sent.length, 2);
  assert.equal(training.sent[0].subject, "Запись на обучение");
  assert.equal(training.sent[1].to, "owner@example.com");
});

test("filled honeypot returns success without sending either email", async () => {
  for (const kind of ["service", "training"]) {
    const f = fixture();
    const run = kind === "service" ? f.runService : f.runTraining;
    assert.deepEqual({ ...await run(f.form({ website: "https://spam.invalid" })) }, { success: true });
    assert.equal(f.sent.length, 0);
  }
});

test("implausibly fast submissions are rejected without sending email", async () => {
  for (const kind of ["service", "training"]) {
    const f = fixture();
    const run = kind === "service" ? f.runService : f.runTraining;
    const result = await run(f.form({ formStartedAt: String(Date.now()) }));
    assert.equal(result.success, false);
    assert.match(result.error, /быстро/);
    assert.equal(f.sent.length, 0);
  }
});

test("incomplete phone numbers are rejected by the server", async () => {
  for (const kind of ["service", "training"]) {
    const f = fixture();
    const run = kind === "service" ? f.runService : f.runTraining;
    const result = await run(f.form({ phone: "12345" }));
    assert.equal(result.success, false);
    assert.equal(f.sent.length, 0);
  }
});

test("fourth request from one email in an hour is rate limited", async () => {
  const f = fixture();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.deepEqual({ ...await f.runService(f.form()) }, { success: true });
  }
  const sentBeforeRejectedAttempt = f.sent.length;
  const result = await f.runService(f.form());
  assert.equal(result.success, false);
  assert.match(result.error, /Слишком много/);
  assert.equal(f.sent.length, sentBeforeRejectedAttempt);
});

test("sixth request from one IP in an hour is rate limited across emails", async () => {
  const f = fixture({ ip: "203.0.113.99" });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.deepEqual({ ...await f.runTraining(f.form({ email: `owner${attempt}@example.com` })) }, { success: true });
  }
  const sentBeforeRejectedAttempt = f.sent.length;
  const result = await f.runTraining(f.form({ email: "sixth@example.com" }));
  assert.equal(result.success, false);
  assert.match(result.error, /Слишком много/);
  assert.equal(f.sent.length, sentBeforeRejectedAttempt);
});
