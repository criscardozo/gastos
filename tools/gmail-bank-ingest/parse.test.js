import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  bankChargeId,
  neighbourChargeIds,
  neighbourIsSamePurchase,
  bankEmailText,
  classifyBankNotification,
  householdDate,
  moneyToCents,
  parseBankNotification,
} from "./parse.js";

/** The real notification, with the cardholder name and card digits scrubbed. */
const SAMPLE = readFileSync(
  fileURLToPath(new URL("./fixtures/consumo-autorizado.html", import.meta.url)),
  "utf-8",
);

const SYDNEY = "Australia/Sydney";

describe("parseBankNotification", () => {
  it("reads the charge out of the bank's real email", () => {
    const charge = parseBankNotification(SAMPLE, SYDNEY);
    expect(charge).toEqual({
      usdCents: 6390,
      // 01/08/2026 02:13 ART = 05:13 UTC = 15:13 in Sydney: same day.
      date: "2026-08-01",
      merchant: "COLES 0831",
      cardLast4: "1234",
    });
  });

  it("decodes the entities a merchant name can carry, in one pass", () => {
    // Quotes and apostrophes in every spelling the mailer might use. Before,
    // only a handful were known and "&quot;" reached the ledger as text.
    expect(bankEmailText("CAF&Eacute; &quot;EL SOL&quot; D&#39;ARG &#x41;&#66;")).toBe(
      'CAFÉ "EL SOL" D\'ARG AB',
    );
    // One pass: what &amp; turns into is not decoded again.
    expect(bankEmailText("A &amp;quot; B")).toBe("A &quot; B");
    // Lowercase stays lowercase; unknown names and code 0 are left alone.
    expect(bankEmailText("autorizaci&oacute;n &bogus; &#0;")).toBe(
      "autorización &bogus; &#0;",
    );
    expect(bankEmailText("a&nbsp;&nbsp;b")).toBe("a b");
  });

  it("reads a merchant with quotes through to the charge", () => {
    const charge = parseBankNotification(
      body({}).replace("COLES 0831", "LA &quot;ESQUINA&quot;"),
      SYDNEY,
    );
    expect(charge?.merchant).toBe('LA "ESQUINA"');
  });

  it("survives the amount being split across tags", () => {
    // The mailer wraps "U$S" and "63,90" in separate <span>s.
    expect(bankEmailText("<b><span>U$S</span> <span>63,90</span></b>")).toBe(
      "U$S 63,90",
    );
  });

  it("files the charge under the household's day, not Argentina's", () => {
    // 31/07 21:30 ART is already 10:30 on 1 August in Sydney.
    const charge = parseBankNotification(
      body({ date: "31/07/2026", time: "21:30" }),
      SYDNEY,
    );
    expect(charge?.date).toBe("2026-08-01");
  });

  it("keeps the same day when the conversion does not cross midnight", () => {
    const charge = parseBankNotification(
      body({ date: "31/07/2026", time: "02:13" }),
      SYDNEY,
    );
    expect(charge?.date).toBe("2026-07-31");
  });

  it("ignores a reversal — there is no expense to verify", () => {
    const reversal = body({}).replace(
      "autorización de consumo",
      "reverso de autorización de consumo",
    );
    expect(parseBankNotification(reversal, SYDNEY)).toBeNull();
  });

  it("ignores an email that is not a purchase notice at all", () => {
    expect(
      parseBankNotification("<p>Tu resumen ya está disponible</p>", SYDNEY),
    ).toBeNull();
  });

  it("returns null rather than half a charge when the date is missing", () => {
    expect(parseBankNotification(body({ withDate: false }), SYDNEY)).toBeNull();
  });

  it("copes with a thousands separator and no card line", () => {
    const charge = parseBankNotification(
      body({ amount: "1.234,56", withCard: false }),
      SYDNEY,
    );
    expect(charge?.usdCents).toBe(123456);
    expect(charge?.cardLast4).toBeNull();
  });

  it("takes the merchant without the trailing padding the mailer adds", () => {
    const charge = parseBankNotification(
      body({ merchant: "WOOLWORTHS 2914      " }),
      SYDNEY,
    );
    expect(charge?.merchant).toBe("WOOLWORTHS 2914");
  });
});

describe("classifyBankNotification", () => {
  // A purchase notice this cannot read used to come back as null like any
  // other mail, get remembered as seen, and never be read again — while the
  // heartbeat stayed green. A change in the bank's wording would have stopped
  // every charge with nothing saying so.
  it("tells a purchase it could not read from a mail that is not a purchase", () => {
    expect(classifyBankNotification(SAMPLE, SYDNEY).status).toBe("charge");
    expect(
      classifyBankNotification("<p>Tu resumen ya está disponible</p>", SYDNEY).status,
    ).toBe("ignored");
    expect(classifyBankNotification(body({ withDate: false }), SYDNEY).status).toBe(
      "unparsed",
    );
    // Single-digit day and month: not the shape the bank sends today.
    expect(classifyBankNotification(body({ date: "1/8/2026" }), SYDNEY).status).toBe(
      "unparsed",
    );
  });

  it("calls a reversal ignored, not unparsed", () => {
    const reversal = body({}).replace(
      "autorización de consumo",
      "reverso de autorización de consumo",
    );
    expect(classifyBankNotification(reversal, SYDNEY).status).toBe("ignored");
  });

  it("does not read a reversal into the merchant's name", () => {
    // The reversal check read the WHOLE mail, merchant included, so a shop
    // called this was dropped and remembered as seen for good.
    for (const merchant of ["REVERSE CAFE", "DEVOLUCION SHOP", "RECHAZO BAR"]) {
      const result = classifyBankNotification(body({ merchant }), SYDNEY);
      expect(result.status, merchant).toBe("charge");
      expect(result.charge?.merchant).toBe(merchant);
    }
  });

  it("does not guess at an amount written another way", () => {
    // "63.90" read as 6390 dollars: the dot was taken as thousands.
    expect(classifyBankNotification(body({ amount: "63.90" }), SYDNEY).status).toBe(
      "unparsed",
    );
    expect(classifyBankNotification(body({ amount: "1,234.56" }), SYDNEY).status).toBe(
      "unparsed",
    );
  });
});

describe("moneyToCents", () => {
  it("treats the comma as the decimal separator", () => {
    expect(moneyToCents("63,90")).toBe(6390);
    expect(moneyToCents("1.234,56")).toBe(123456);
    expect(moneyToCents("8")).toBe(800);
  });

  it("rejects anything that is not a positive amount", () => {
    expect(moneyToCents("0,00")).toBeNull();
    expect(moneyToCents("")).toBeNull();
    expect(moneyToCents("abc")).toBeNull();
    // Only the bank's own shape: comma for decimals, dots for thousands.
    expect(moneyToCents("63.90")).toBeNull();
    expect(moneyToCents("1,234.56")).toBeNull();
    expect(moneyToCents("63,90,")).toBeNull();
    expect(moneyToCents("1234,56")).toBe(123456);
  });
});

describe("householdDate", () => {
  it("converts ART wall time to the household calendar date", () => {
    expect(householdDate(2026, 8, 1, 2, 13, SYDNEY)).toBe("2026-08-01");
    expect(householdDate(2026, 7, 31, 21, 30, SYDNEY)).toBe("2026-08-01");
    // Sydney is +11 in January (DST) — the offset is not hardcoded anywhere.
    expect(householdDate(2026, 1, 15, 22, 0, SYDNEY)).toBe("2026-01-16");
  });
});

/** A minimal notification body, shaped like the real one. */
function body({
  amount = "63,90",
  merchant = "COLES 0831",
  date = "01/08/2026",
  time = "02:13",
  withDate = true,
  withCard = true,
} = {}) {
  const when = withDate
    ? `, el día <b><span>${date}</b> a las <b><span>${time}hs</span></b>`
    : ", hoy";
  const card = withCard ? " finalizada en <b><span>1234</span></b>" : "";
  return `<p>Queremos informarte que registramos una autorización de consumo de <b><span>U$S</span> <span>${amount}</span></b> en el establecimiento <b><span>${merchant}</span></b>${when} con la tarjeta de <b><span>NOMBRE APELLIDO</span></b>${card}</p>`;
}

describe("bankChargeId (shared/bank-charge-id-vectors.json)", () => {
  const vectors = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../../shared/bank-charge-id-vectors.json", import.meta.url)),
      "utf-8",
    ),
  );

  it("runs every case, and there are cases to run", () => {
    expect(vectors.cases.length).toBeGreaterThan(2);
    const wrong = vectors.cases
      .map((c) => [c.name, bankChargeId(c.date, c.usdCents, c.cardLast4), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });
});

describe("neighbourChargeIds (shared/bank-charge-id-vectors.json)", () => {
  const vectors = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../../shared/bank-charge-id-vectors.json", import.meta.url)),
      "utf-8",
    ),
  );

  it("runs every case, and there are cases to run", () => {
    expect(vectors.neighbours.cases.length).toBeGreaterThan(2);
    const wrong = vectors.neighbours.cases
      .map((c) => [c.name, neighbourChargeIds(c.date, c.usdCents, c.cardLast4), c.expected])
      .filter(([, got, expected]) => JSON.stringify(got) !== JSON.stringify(expected));
    expect(wrong).toEqual([]);
  });
});

describe("neighbourIsSamePurchase (shared/bank-charge-id-vectors.json)", () => {
  const vectors = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../../shared/bank-charge-id-vectors.json", import.meta.url)),
      "utf-8",
    ),
  );

  it("runs every case, and there are cases to run", () => {
    expect(vectors.neighbourIsSamePurchase.cases.length).toBeGreaterThan(3);
    const wrong = vectors.neighbourIsSamePurchase.cases
      .map((c) => [
        c.name,
        neighbourIsSamePurchase(c.filing, c.neighbourSource, c.bothSources),
        c.expected,
      ])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });
});

// The iOS notification reader (BankNotification.usdCents) runs the same file:
// both file the same bank's charges under the same id, so they must read the
// same figure.
describe("moneyToCents (shared/usd-amount-vectors.json)", () => {
  const vectors = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../../shared/usd-amount-vectors.json", import.meta.url)),
      "utf-8",
    ),
  );

  it("runs every case, and there are cases to run", () => {
    expect(vectors.cases.length).toBeGreaterThan(2);
    const wrong = vectors.cases
      .map((c) => [c.name, moneyToCents(c.raw), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });
});

describe("a full stop after the amount", () => {
  it("is not part of the figure, as on iOS", () => {
    // "U$S 7,24." — the sentence's full stop right after the number. iOS
    // trims it before reading the cents; the ingest called the mail
    // unreadable, so one text could give two outcomes.
    const result = classifyBankNotification(body({ amount: "7,24." }), SYDNEY);
    expect(result.status).toBe("charge");
    expect(result.charge.usdCents).toBe(724);
  });
});
