import { createContext, useContext } from 'react';

const OrganizationContext = createContext({
  organization: null,
  setOrganization: () => {},
});

export function OrganizationProvider({ value, children }) {
  return (
    <OrganizationContext.Provider value={value}>
      {children}
    </OrganizationContext.Provider>
  );
}

export function useOrganization() {
  return useContext(OrganizationContext);
}
