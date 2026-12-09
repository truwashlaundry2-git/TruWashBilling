import { createContext, useContext, useEffect, useReducer, useRef, useState } from "react";
import { defaultRates, defaultShop, RATES_VERSION } from "./defaults";
import { nextBillNo, nextToken, toInputDate } from "./format";

const KEY = "truwash.billing.v1";

export function freshState() {
  return { shop: defaultShop(), rates: defaultRates(), bills: [], ratesVersion: RATES_VERSION };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return freshState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return freshState();
    const keepRates = parsed.ratesVersion === RATES_VERSION && Array.isArray(parsed.rates) && parsed.rates.length;
    return {
      shop: { ...defaultShop(), ...(parsed.shop || {}) },
      rates: keepRates ? parsed.rates : defaultRates(),
      bills: Array.isArray(parsed.bills) ? parsed.bills : [],
      ratesVersion: RATES_VERSION,
    };
  } catch {
    return freshState();
  }
}

function reducer(state, action) {
  switch (action.type) {
    case "shop":
      return { ...state, shop: { ...state.shop, ...action.patch } };
    case "add-bill":
      return { ...state, bills: [action.bill, ...state.bills] };
    case "update-bill":
      return {
        ...state,
        bills: state.bills.map((bill) => (bill.id === action.id ? { ...bill, ...action.patch } : bill)),
      };
    case "delete-bill":
      return { ...state, bills: state.bills.filter((bill) => bill.id !== action.id) };
    case "save-rate": {
      const rate = { unit: "pc", popular: false, ...action.rate };
      const exists = state.rates.some((item) => item.id === rate.id);
      return {
        ...state,
        rates: exists ? state.rates.map((item) => (item.id === rate.id ? { ...item, ...rate } : item)) : [...state.rates, rate],
      };
    }
    case "delete-rate":
      return { ...state, rates: state.rates.filter((item) => item.id !== action.id) };
    case "set-rates":
      return { ...state, rates: action.rates };
    case "replace":
      return action.state;
    default:
      return state;
  }
}

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, null, loadState);
  const ref = useRef(state);
  ref.current = state;
  const remote = useRef(false);
  const dirty = useRef(false);
  const [storageError, setStorageError] = useState(false);
  const [usingDatabase, setUsingDatabase] = useState(false);

  function sync(path, method, body) {
    if (!remote.current) return;
    fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
      .then((response) => {
        if (!response.ok && response.status !== 503) setStorageError(true);
      })
      .catch(() => setStorageError(true));
  }

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [state]);

  function commit(action) {
    const next = reducer(ref.current, action);
    ref.current = next;
    dispatch(action);
    return next;
  }

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const response = await fetch("/api/state");
        if (cancel || response.status === 503) return;
        if (!response.ok) throw new Error("database");
        const data = await response.json();
        if (cancel) return;
        remote.current = true;
        setUsingDatabase(true);
        if (dirty.current) {
          sync("/api/state", "PUT", ref.current);
          return;
        }
        const local = loadState();
        if ((!data.bills || data.bills.length === 0) && local.bills.length) {
          await fetch("/api/state", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(local),
          });
          return;
        }
        const keepRates = data.ratesVersion === RATES_VERSION && Array.isArray(data.rates) && data.rates.length;
        const next = {
          shop: { ...defaultShop(), ...(data.shop || {}) },
          rates: keepRates ? data.rates : defaultRates(),
          bills: Array.isArray(data.bills) ? data.bills : [],
          ratesVersion: RATES_VERSION,
        };
        if (!keepRates) {
          await fetch("/api/rates", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rates: next.rates, ratesVersion: RATES_VERSION }),
          });
        }
        if (!cancel && !dirty.current) commit({ type: "replace", state: next });
      } catch {
        /* the server is off, so this browser keeps its own copy */
      }
    })();
    return () => {
      cancel = true;
    };
  }, []);

  const api = {
    shop: state.shop,
    rates: state.rates,
    bills: state.bills,
    storageError,
    usingDatabase,
    saveShop(patch) {
      dirty.current = true;
      const next = commit({ type: "shop", patch });
      sync("/api/shop", "PUT", next.shop);
    },
    saveBill(draft) {
      dirty.current = true;
      const now = new Date().toISOString();
      if (draft.id) {
        const prev = ref.current.bills.find((bill) => bill.id === draft.id);
        const patch = {
          ...draft,
          number: prev?.number || draft.number,
          token: prev?.token ?? draft.token,
          tokenDate: prev?.tokenDate || draft.tokenDate,
          createdAt: prev?.createdAt || now,
          updatedAt: now,
        };
        commit({ type: "update-bill", id: draft.id, patch });
        const saved = { ...prev, ...patch };
        sync(`/api/bills/${saved.id}`, "PUT", saved);
        return saved;
      }
      const bill = {
        ...draft,
        id: crypto.randomUUID(),
        number: nextBillNo(ref.current.bills, ref.current.shop.billPrefix),
        token: nextToken(ref.current.bills),
        tokenDate: toInputDate(new Date()),
        createdAt: now,
        updatedAt: now,
      };
      commit({ type: "add-bill", bill });
      sync(`/api/bills/${bill.id}`, "PUT", bill);
      return bill;
    },
    updateBill(id, patch) {
      dirty.current = true;
      const nextPatch = { ...patch, updatedAt: new Date().toISOString() };
      commit({ type: "update-bill", id, patch: nextPatch });
      const saved = ref.current.bills.find((bill) => bill.id === id);
      if (saved) sync(`/api/bills/${id}`, "PUT", saved);
    },
    deleteBill(id) {
      dirty.current = true;
      commit({ type: "delete-bill", id });
      sync(`/api/bills/${id}`, "DELETE");
    },
    saveRate(rate) {
      dirty.current = true;
      const next = { unit: "pc", popular: false, ...rate, id: rate.id || crypto.randomUUID() };
      commit({ type: "save-rate", rate: next });
      sync(`/api/rates/${next.id}`, "PUT", next);
      return next;
    },
    deleteRate(id) {
      dirty.current = true;
      commit({ type: "delete-rate", id });
      sync(`/api/rates/${id}`, "DELETE");
    },
    restoreRates() {
      dirty.current = true;
      const rates = defaultRates();
      commit({ type: "set-rates", rates });
      sync("/api/rates", "PUT", { rates, ratesVersion: RATES_VERSION });
    },
    replaceAll(data) {
      dirty.current = true;
      const next = {
        shop: { ...defaultShop(), ...(data.shop || {}) },
        rates: Array.isArray(data.rates) && data.rates.length ? data.rates : defaultRates(),
        bills: Array.isArray(data.bills) ? data.bills : [],
        ratesVersion: RATES_VERSION,
      };
      commit({ type: "replace", state: next });
      sync("/api/state", "PUT", next);
    },
    resetAll() {
      dirty.current = true;
      const next = freshState();
      commit({ type: "replace", state: next });
      sync("/api/state", "PUT", next);
    },
  };

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("Store missing");
  return ctx;
}
