/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect } from 'react';

const CurrencyContext = createContext();

export const CURRENCIES = {
  PKR: { symbol: 'Rs. ', code: 'PKR', label: 'Pakistani Rupee (PKR)' },
  USD: { symbol: '$', code: 'USD', label: 'US Dollar (USD)' },
  CNY: { symbol: '¥', code: 'CNY', label: 'Chinese Yuan (CNY)' },
};

export function CurrencyProvider({ children }) {
  const [currencyKey, setCurrencyKey] = useState(() => {
    return localStorage.getItem('hq_currency') || 'PKR';
  });

  useEffect(() => {
    localStorage.setItem('hq_currency', currencyKey);
  }, [currencyKey]);

  const activeCurrency = CURRENCIES[currencyKey] || CURRENCIES.PKR;

  const formatPrice = (amount) => {
    const numericAmount = Number(amount) || 0;
    return `${activeCurrency.symbol}${numericAmount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  return (
    <CurrencyContext.Provider value={{ currencyKey, setCurrencyKey, activeCurrency, formatPrice }}>
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency() {
  return useContext(CurrencyContext);
}