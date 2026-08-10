// @ts-nocheck -- vendored from PortalJS Cloud default template; kept as-is
import React from "react";

import "rc-slider/assets/index.css";

import { DataStateProvider, useResourceData } from "./DataProvider";
import SearchDataForm from "./SearchDataForm";
import { SettingsDisplayButton, SettingsDisplayPanel } from "./SettingsDisplay";
import TablePagination from "./Pagination";
import TableData from "./Table";
import TableActions from "./TableActions";

interface TableProps {
  data?: Array<Record<string, any>>;
  dataUrl?: string;
}

const ResponsiveGrid: React.FC<TableProps> = ({}) => {
  const { isSettingsDropdownOpen, loading, error } = useResourceData() || {};

  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <p className="font-medium">Preview unavailable</p>
        <p className="mt-1 text-red-600">{error}</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm text-gray-500">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-brand" />
        Loading preview…
      </div>
    );
  }

  // Data grid stays on the sans face — their own thead/tbody td are Larsseit.
  return (
    <div className="font-sans">
      <div className="flex gap-4">
        <SearchDataForm />
        <SettingsDisplayButton />
        <TableActions />
      </div>
      <div className="flex w-full gap-[16px] bg-white">
        {isSettingsDropdownOpen && (
          <div className="order-2 py-4 bg-accent-50 border-l border-accent-100 ml-auto min-w-[250px] max-w-[250px]">
            <SettingsDisplayPanel />
          </div>
        )}
        <TableData />
      </div>
      <div className="mt-4">
        <TablePagination />
      </div>
    </div>
  );
};

const ResponsiveGridWrapper = ({ dataUrl }: TableProps) => {
  return (
    <DataStateProvider dataUrl={dataUrl}>
      <ResponsiveGrid />
    </DataStateProvider>
  );
};

export default ResponsiveGridWrapper;
