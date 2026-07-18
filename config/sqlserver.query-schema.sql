CREATE TABLE dbo.AppQueryDefinitions (
  QueryId NVARCHAR(100) NOT NULL PRIMARY KEY,
  Label NVARCHAR(200) NOT NULL,
  TableName NVARCHAR(200) NOT NULL,
  SchemaName NVARCHAR(128) NOT NULL DEFAULT 'dbo',
  ConditionsJson NVARCHAR(MAX) NULL,
  ResultColumnsJson NVARCHAR(MAX) NULL,
  OrderByColumn NVARCHAR(128) NULL,
  Enabled BIT NOT NULL DEFAULT 1,
  SortOrder INT NOT NULL DEFAULT 0
);

CREATE TABLE dbo.AppQueryPermissions (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  QueryId NVARCHAR(100) NOT NULL,
  RoleName NVARCHAR(100) NOT NULL
);

CREATE INDEX IX_AppQueryPermissions_QueryId ON dbo.AppQueryPermissions(QueryId);
CREATE INDEX IX_AppQueryPermissions_RoleName ON dbo.AppQueryPermissions(RoleName);
