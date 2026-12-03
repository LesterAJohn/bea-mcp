// Normalized BEA API operation inventory.
//
// Source of truth: the committed documentation snapshot in this repository:
//   - docs/bea-api-user-guide.pdf (official BEA API user guide snapshot)
//   - docs/bea-api-user-guide.html (API index page snapshot)
// Official upstream sources:
//   - https://apps.bea.gov/API/docs/index.htm
//   - https://apps.bea.gov/api/_pdf/bea_web_service_api_user_guide.pdf
//   - Endpoint: https://apps.bea.gov/api/data
//
// The BEA data API is a single HTTPS GET endpoint keyed by a registered
// 36-character UserID with method-style operations. This module is the
// reviewed, normalized inventory used by the MCP tool catalog, the
// discovery tools, and the reproducible inventory scripts
// (npm run inventory:generate / npm run inventory:check).
//
// Nothing in this file is inferred from live traffic; entries derive from the
// committed user guide snapshot. Uncertainties are recorded explicitly.

export const BEA_API_PROVENANCE = {
  service: "U.S. Bureau of Economic Analysis (BEA) data API",
  endpoint: "https://apps.bea.gov/api/data",
  documentationSnapshot: [
    "docs/bea-api-user-guide.pdf",
    "docs/bea-api-user-guide.html"
  ],
  officialSources: [
    "https://apps.bea.gov/API/docs/index.htm",
    "https://apps.bea.gov/api/_pdf/bea_web_service_api_user_guide.pdf"
  ],
  retrievedAt: "2026-11-07",
  apiVersion: "unversioned (single endpoint; guide snapshot self-dated 2026)",
  notes: [
    "All operations are HTTP GET against the single /api/data endpoint.",
    "Every request requires a registered 36-character UserID; this MCP stores it in Vault.",
    "ResultFormat JSON (default) or XML.",
    "Documented limits per UserID: 100 requests/minute, 100 MB/minute, 30 errors/minute; HTTP 429 with RETRY-AFTER on throttle."
  ]
};

// Method-level operations. These are the five callable operations of the API.
export const BEA_METHODS = [
  {
    method: "GetDataSetList",
    operationId: "GET /api/data?method=GetDataSetList",
    toolName: "bea_get_dataset_list",
    classification: "read-only",
    description: "List the datasets currently offered by the BEA API.",
    requiredParameters: [],
    optionalParameters: [
      { name: "ResultFormat", description: "JSON (default) or XML." }
    ]
  },
  {
    method: "GetParameterList",
    operationId: "GET /api/data?method=GetParameterList",
    toolName: "bea_get_parameter_list",
    classification: "read-only",
    description:
      "List required and optional parameters for a dataset, including data types, defaults, and multi-value flags.",
    requiredParameters: [
      { name: "DatasetName", description: "Dataset to describe (see GetDataSetList)." }
    ],
    optionalParameters: [
      { name: "ResultFormat", description: "JSON (default) or XML." }
    ]
  },
  {
    method: "GetParameterValues",
    operationId: "GET /api/data?method=GetParameterValues",
    toolName: "bea_get_parameter_values",
    classification: "read-only",
    description: "List the valid values for one dataset parameter.",
    requiredParameters: [
      { name: "DatasetName", description: "Dataset owning the parameter." },
      { name: "ParameterName", description: "Parameter whose valid values are requested." }
    ],
    optionalParameters: [
      { name: "ResultFormat", description: "JSON (default) or XML." },
      {
        name: "(additional dataset parameters)",
        description: "Some datasets accept extra parameters (for example TableName) to constrain values."
      }
    ]
  },
  {
    method: "GetParameterValuesFiltered",
    operationId: "GET /api/data?method=GetParameterValuesFiltered",
    toolName: "bea_get_parameter_values_filtered",
    classification: "read-only",
    description:
      "Return valid values for a TargetParameter constrained by other supplied dataset parameters. Not implemented for every dataset (NIPA returns API error 34).",
    requiredParameters: [
      { name: "DatasetName", description: "Dataset owning the parameters." },
      { name: "TargetParameter", description: "Single parameter whose filtered values are requested." }
    ],
    optionalParameters: [
      { name: "ResultFormat", description: "JSON (default) or XML." },
      {
        name: "(filter parameters)",
        description: "Other dataset parameters used as filters; Regional documents TableName/LineCode/Year/GeoFips targets."
      }
    ]
  },
  {
    method: "GetData",
    operationId: "GET /api/data?method=GetData",
    toolName: "bea_get_data",
    classification: "read-only",
    description:
      "Retrieve statistical data for one dataset. Required/optional parameters depend on the dataset (see BEA_DATASETS and the dataset-specific tools).",
    requiredParameters: [
      { name: "DatasetName", description: "Dataset to query." },
      { name: "(dataset parameters)", description: "Dataset-specific required parameters." }
    ],
    optionalParameters: [
      { name: "ResultFormat", description: "JSON (default) or XML." }
    ]
  }
];

// Shared parameter fragments.
const RESULT_FORMAT_NOTE = "ResultFormat JSON (default) or XML may be added to any request.";

// Dataset-level GetData parameter inventory, normalized from the committed
// user guide appendices. "multiple" = documented comma-separated list support.
export const BEA_DATASETS = [
  {
    name: "NIPA",
    toolName: "bea_get_data_nipa",
    description: "Standard National Income and Product Accounts (NIPA) tables.",
    parameters: [
      { name: "TableName", required: true, multiple: false, description: "Standard NIPA table identifier (TableID is discontinued)." },
      { name: "Frequency", required: true, multiple: true, description: "A (annual), Q (quarterly), M (monthly); comma-separated list accepted." },
      { name: "Year", required: true, multiple: true, description: "Comma-separated years; X or ALL for all available years." }
    ],
    documentedErrors: ["34 (GetParameterValuesFiltered is not implemented for NIPA)"],
    notes: "Quarterly/monthly requests return available periods within the selected years."
  },
  {
    name: "NIUnderlyingDetail",
    toolName: "bea_get_data_niunderlyingdetail",
    description: "Standard NIPA underlying detail tables.",
    parameters: [
      { name: "TableName", required: true, multiple: false, description: "Underlying-detail table identifier (TableID is discontinued)." },
      { name: "Frequency", required: true, multiple: true, description: "A, Q, M; comma-separated list accepted." },
      { name: "Year", required: true, multiple: true, description: "Comma-separated years; X or ALL for all available years." }
    ],
    documentedErrors: [],
    notes: "Same request shape as NIPA."
  },
  {
    name: "MNE",
    toolName: "bea_get_data_mne",
    description: "Multinational Enterprises (direct investment and activities of multinational enterprises).",
    parameters: [
      { name: "DirectionOfInvestment", required: true, multiple: false, description: "Outward or Inward; AMNE statistics also permit State and Parent." },
      { name: "Classification", required: true, multiple: false, description: "Results classification; valid values depend on the statistic type." },
      { name: "Year", required: true, multiple: true, description: "Comma-separated years; all for all available years." },
      { name: "SeriesID", required: false, multiple: true, description: "Data series identifier(s); 0 (default) returns all available series." },
      { name: "Country", required: false, multiple: true, description: "Three-digit country/region identifier(s); all (default); 000 is the all-countries total." },
      { name: "Industry", required: false, multiple: true, description: "Four-digit industry identifier(s), generally NAICS; all (default); 0000 is the all-industries total." },
      { name: "GetFootnotes", required: false, multiple: false, description: "yes or no (default no)." },
      { name: "OwnershipLevel", required: false, multiple: false, description: "AMNE only: 0 majority-owned affiliates, 1 all affiliates; must be 1 when DirectionOfInvestment=Parent." },
      { name: "NonBankAffiliatesOnly", required: false, multiple: false, description: "AMNE only: 0 bank and nonbank, 1 nonbank only." },
      { name: "State", required: false, multiple: false, description: "AMNE only: two-digit state FIPS; all (default); 00 total U.S., 70 Other U.S. Areas, 75 Foreign." }
    ],
    documentedErrors: [],
    notes: "DI and AMNE statistic families have different required parameters; use bea_get_parameter_list / bea_get_parameter_values to confirm valid combinations."
  },
  {
    name: "FixedAssets",
    toolName: "bea_get_data_fixedassets",
    description: "Standard Fixed Assets tables.",
    parameters: [
      { name: "TableName", required: true, multiple: false, description: "Fixed Assets table identifier (TableID is discontinued)." },
      { name: "Year", required: true, multiple: true, description: "Comma-separated years; X or ALL for all available years." }
    ],
    documentedErrors: [],
    notes: "Annual data only."
  },
  {
    name: "ITA",
    toolName: "bea_get_data_ita",
    description: "International Transactions Accounts.",
    parameters: [
      { name: "Indicator", required: false, multiple: true, description: "Transaction type(s). Normally exactly one specific value unless exactly one specific AreaOrCountry is requested." },
      { name: "AreaOrCountry", required: false, multiple: true, description: "Counterparty area/country; AllCountries (default) is the total, All requests area/country detail." },
      { name: "Frequency", required: false, multiple: true, description: "A, QSA (quarterly seasonally adjusted), QNSA (quarterly not seasonally adjusted)." },
      { name: "Year", required: false, multiple: true, description: "Comma-separated years; All for all available years." }
    ],
    documentedErrors: [],
    notes: "Indicator/AreaOrCountry combination rules apply; see the user guide."
  },
  {
    name: "IIP",
    toolName: "bea_get_data_iip",
    description: "International Investment Position.",
    parameters: [
      { name: "TypeOfInvestment", required: false, multiple: true, description: "Type(s) of investment; All default. Normally one value unless exactly one specific Year is requested." },
      { name: "Component", required: false, multiple: true, description: "Position or change component(s), e.g. Pos, ChgPosTrans; All default." },
      { name: "Frequency", required: false, multiple: true, description: "A or QNSA; All default." },
      { name: "Year", required: false, multiple: true, description: "Comma-separated years; ALL for all available years." }
    ],
    documentedErrors: [],
    notes: "TypeOfInvestment/Year combination rules apply; see the user guide."
  },
  {
    name: "InputOutput",
    toolName: "bea_get_data_inputoutput",
    description: "Input-Output statistics (make/use tables and requirements tables).",
    parameters: [
      { name: "TableID", required: true, multiple: true, description: "Input-Output table identifier(s); comma-separated list accepted." },
      { name: "Year", required: true, multiple: true, description: "Comma-separated years; ALL for all available periods." }
    ],
    documentedErrors: ["205 (no data matched the selected criteria)"],
    notes: ""
  },
  {
    name: "IntlServTrade",
    toolName: "bea_get_data_intlservtrade",
    description: "International Services Trade.",
    parameters: [
      { name: "TypeOfService", required: false, multiple: true, description: "Service type(s); All default. Normally one specific value unless one specific AreaOrCountry is selected." },
      { name: "TradeDirection", required: false, multiple: true, description: "Exports, Imports, Balance, SupplementalIns; All default." },
      { name: "Affiliation", required: false, multiple: true, description: "AllAffiliations, Unaffiliated, Affiliated, UsParents, UsAffiliates; All default." },
      { name: "AreaOrCountry", required: false, multiple: true, description: "AllCountries (default) is the total; All returns area/country detail." },
      { name: "Year", required: false, multiple: true, description: "Comma-separated years; All for all available years." }
    ],
    documentedErrors: [],
    notes: "TypeOfService/AreaOrCountry combination rules apply."
  },
  {
    name: "IntlServSTA",
    toolName: "bea_get_data_intlservsta",
    description: "International Services Supplied Through Affiliates.",
    parameters: [
      { name: "Channel", required: false, multiple: true, description: "Mofas, Mousas, AllChannels, Trade, UsExportsByMousas, UsImportsFromMofas; All default." },
      { name: "Destination", required: false, multiple: true, description: "MOFA destinations (AllForeign, ForeignAffs, ForeignUnaff, HostCtry, ...) or MOUSA AllUs; All default." },
      { name: "Industry", required: false, multiple: true, description: "Supplying affiliate's industry; All default (guide also references AllInd as the all-industries total).", uncertain: true },
      { name: "AreaOrCountry", required: false, multiple: true, description: "MOFAs: affiliate's area/country; MOUSAs: ultimate beneficial owner's area/country; AllCountries default." },
      { name: "Year", required: false, multiple: true, description: "Comma-separated years; All for all available years." }
    ],
    documentedErrors: [],
    notes: ""
  },
  {
    name: "GDPbyIndustry",
    toolName: "bea_get_data_gdpbyindustry",
    description: "GDP by Industry statistics.",
    parameters: [
      { name: "TableID", required: true, multiple: true, description: "Table identifier(s); ALL for all tables." },
      { name: "Frequency", required: true, multiple: true, description: "A, Q, or A,Q; quarterly availability depends on the table." },
      { name: "Year", required: true, multiple: true, description: "Comma-separated years; ALL for all available years." },
      { name: "Industry", required: true, multiple: true, description: "Industry code(s); ALL for all industries." }
    ],
    documentedErrors: ["204 (retrieval error: ineligible quarterly table, invalid year/industry, or no data)"],
    notes: ""
  },
  {
    name: "Regional",
    toolName: "bea_get_data_regional",
    description: "Regional income and product statistics (replaces the deprecated RegionalData, RegionalIncome, and RegionalProduct datasets).",
    parameters: [
      { name: "TableName", required: true, multiple: false, description: "Published Regional table name (single value for GetData)." },
      { name: "LineCode", required: true, multiple: false, description: "Statistic line in the table; ALL retrieves all statistics but then only one GeoFips is allowed." },
      { name: "GeoFips", required: true, multiple: true, description: "Geography code(s), state postal abbreviations, or special values STATE, COUNTY, MSA, TERR, PORT. Single value required when LineCode=ALL." },
      { name: "Year", required: false, multiple: true, description: "Comma-separated years; LAST5 (default), LAST10, or ALL." }
    ],
    documentedErrors: [
      "40 (invalid or missing/incompatible Regional parameters)",
      "203 (no parameter values match the filtered list requested)"
    ],
    notes: "GetParameterValuesFiltered is documented for Regional with TargetParameter in {Year, GeoFips, TableName, LineCode}."
  },
  {
    name: "UnderlyingGDPbyIndustry",
    toolName: "bea_get_data_underlyinggdpbyindustry",
    description: "Underlying GDP by Industry statistics (annual only; data begin in 1997).",
    parameters: [
      { name: "TableID", required: true, multiple: true, description: "Table identifier(s); ALL for all tables." },
      { name: "Frequency", required: true, multiple: true, description: "A (annual). Quarterly requests return API error 206." },
      { name: "Year", required: true, multiple: true, description: "Comma-separated years; ALL for all available years." },
      { name: "Industry", required: true, multiple: true, description: "Industry code(s); ALL for all industries." }
    ],
    documentedErrors: ["206 (retrieval error: invalid frequency/year/industry)"],
    notes: ""
  },
  {
    name: "APIDatasetMetaData",
    toolName: null,
    description:
      "Metadata about other API datasets. The committed guide snapshot lists this dataset in GetDataSetList but documents no GetData parameter appendix for it.",
    parameters: [],
    documentedErrors: [],
    notes:
      "No dedicated typed tool is generated because the snapshot documents no parameters. Use bea_get_parameter_list to discover its live parameters and bea_get_data (datasetName=APIDatasetMetaData) to query it.",
    undocumentedParameters: true
  }
];

export const BEA_DEPRECATED_DATASETS = [
  { name: "RegionalData", replacement: "Regional", status: "deprecated/obsolete; calls no longer function" },
  { name: "RegionalIncome", replacement: "Regional", status: "deprecated/obsolete; calls no longer function" },
  { name: "RegionalProduct", replacement: "Regional", status: "deprecated/obsolete; calls no longer function" }
];

export const BEA_DOCUMENTED_ERRORS = [
  { code: 1, meaning: "Invalid Request - Invalid API UserId." },
  { code: 7, meaning: "Request Denied - exceeded requests-per-minute quota (throttling example)." },
  { code: 34, meaning: "GetParameterValuesFiltered is not implemented for the dataset (example: NIPA)." },
  { code: 40, meaning: "Regional GetData: required parameters missing, invalid, or incompatible." },
  { code: 203, meaning: "Regional filtered lookup: no parameter values match the filtered list requested." },
  { code: 204, meaning: "GDP by Industry retrieval error (ineligible quarterly table, invalid year/industry, or no data)." },
  { code: 205, meaning: "Input-Output retrieval error (no data matched the selected criteria)." },
  { code: 206, meaning: "Underlying GDP by Industry retrieval error (invalid frequency/year/industry)." }
];

export const BEA_USAGE_LIMITS = {
  requestsPerMinute: 100,
  dataMegabytesPerMinute: 100,
  errorsPerMinute: 30,
  throttleBehavior:
    "HTTP 429 with a RETRY-AFTER header (seconds); the timeout is currently one minute and may be adjusted dynamically."
};

export function listDatasets() {
  return BEA_DATASETS.map(({ name, toolName, description, undocumentedParameters }) => ({
    name,
    toolName,
    description,
    undocumentedParameters: Boolean(undocumentedParameters)
  }));
}

// Flattened operation list used by discovery tools and the inventory scripts.
export function listOperations() {
  const methodOperations = BEA_METHODS.map((entry) => ({
    operationId: entry.operationId,
    httpMethod: "GET",
    path: "/api/data",
    apiMethod: entry.method,
    dataset: null,
    toolName: entry.toolName,
    classification: entry.classification,
    description: entry.description,
    requiredParameters: entry.requiredParameters.map((p) => p.name),
    optionalParameters: entry.optionalParameters.map((p) => p.name),
    implementationStatus: "implemented",
    notes: RESULT_FORMAT_NOTE
  }));

  const datasetOperations = BEA_DATASETS.map((dataset) => ({
    operationId: `GET /api/data?method=GetData&DatasetName=${dataset.name}`,
    httpMethod: "GET",
    path: "/api/data",
    apiMethod: "GetData",
    dataset: dataset.name,
    toolName: dataset.toolName ?? "bea_get_data",
    classification: "read-only",
    description: dataset.description,
    requiredParameters: dataset.parameters.filter((p) => p.required).map((p) => p.name),
    optionalParameters: dataset.parameters.filter((p) => !p.required).map((p) => p.name),
    implementationStatus: dataset.toolName ? "implemented" : "implemented-via-generic-getdata",
    notes: dataset.notes || RESULT_FORMAT_NOTE
  }));

  return [...methodOperations, ...datasetOperations];
}
