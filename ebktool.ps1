#!/usr/bin/env pwsh

[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Command = 'transactions',

    [Parameter(Position = 1)]
    [string]$Action = 'list',

    [string]$BaseUrl,
    [string]$LoginName,
    [string]$Password,
    [string]$Token,
    [string]$Passcode,
    [string]$RecoveryCode,
    [string]$AcceptLanguage,
    [switch]$Help,
    [switch]$SkipLogout,
    [switch]$Json,

    [string]$Id,
    [string]$Type,
    [string[]]$Account,
    [string[]]$AccountIds,
    [string[]]$Category,
    [string[]]$CategoryIds,
    [string[]]$Tags,
    [string[]]$TagIds,
    [string]$TagFilter,
    [string]$AmountFilter,
    [string]$Keyword,
    [ValidateRange(1, 50)]
    [int]$Count = 20,
    [ValidateRange(0, [int]::MaxValue)]
    [int]$Page = 0,
    [string]$MaxTime,
    [string]$MinTime,
    [switch]$WithCount,
    [switch]$WithPictures,
    [switch]$TrimAccount,
    [switch]$TrimCategory,
    [switch]$TrimTag,
    [string]$StartTime,
    [string]$EndTime,
    [string]$Time,
    [Nullable[int]]$UtcOffset = $null,
    [string]$Comment,
    [string]$GeoLocation,
    [switch]$HideAmount,
    [string]$Amount,
    [string]$DestinationAmount,
    [string]$DestinationAccount
)

$ErrorActionPreference = 'Stop'

$script:CurrentToken = $null
$script:CurrentTokenNeedsLogout = $false
$script:FlatAccountsCache = $null
$script:FlatCategoriesCache = $null
$script:FlatTagsCache = $null

function Write-Usage {
    @'
Usage:
  .\ebktool.ps1 version
  .\ebktool.ps1 accounts
  .\ebktool.ps1 categories
  .\ebktool.ps1 tags
  .\ebktool.ps1 transactions list [filters]
  .\ebktool.ps1 transactions all [filters]
  .\ebktool.ps1 transactions get -Id <transaction-id>
  .\ebktool.ps1 transactions add -Type <balance|income|expense|transfer> -Account <name-or-id> -Amount <amount> [options]

Environment:
  EBKTOOL_SERVER_BASEURL   ezBookkeeping root URL, for example: https://money.krwa.ru
  EBKTOOL_LOGIN_NAME      login name
  EBKTOOL_PASSWORD        password
  EBKTOOL_TOKEN           optional API token; if present, it is used directly
  EBKTOOL_2FA_PASSCODE    optional TOTP code if login requires 2FA
  EBKTOOL_2FA_RECOVERY_CODE optional recovery code if login requires 2FA
  EBKTOOL_ACCEPT_LANGUAGE optional language header, default: ru

Notes:
  - Password login is used automatically when no token is set.
  - Temporary tokens created from login credentials are revoked after each command.
  - Amounts are entered in normal currency units, the tool converts them to ezBookkeeping cents.
  - For transfer transactions, DestinationAmount defaults to Amount when omitted.
  - For balance modification transactions, Amount is the target balance.
'@ | Write-Host
}

function Import-DotEnvFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        return
    }

    foreach ($line in Get-Content -LiteralPath $Path) {
        $trimmed = $line.Trim()

        if ($trimmed.Length -lt 1 -or $trimmed.StartsWith('#')) {
            continue
        }

        if ($trimmed -notmatch '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            continue
        }

        $name = $Matches[1]
        $value = $Matches[2].Trim()

        if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
            $value = $value.Substring(1, $value.Length - 2)
        }

        if ([string]::IsNullOrWhiteSpace([System.Environment]::GetEnvironmentVariable($name, 'Process'))) {
            [System.Environment]::SetEnvironmentVariable($name, $value, 'Process')
        }
    }
}

function Get-ConfiguredValue {
    param(
        [string]$ExplicitValue,
        [string]$EnvName,
        [string]$DefaultValue = $null
    )

    if (-not [string]::IsNullOrWhiteSpace($ExplicitValue)) {
        return $ExplicitValue
    }

    $envValue = [System.Environment]::GetEnvironmentVariable($EnvName, 'Process')
    if (-not [string]::IsNullOrWhiteSpace($envValue)) {
        return $envValue
    }

    return $DefaultValue
}

function Get-FirstStringValue {
    param(
        [object]$Value
    )

    if ($null -eq $Value) {
        return $null
    }

    if ($Value -is [Array]) {
        foreach ($item in $Value) {
            if (-not [string]::IsNullOrWhiteSpace([string]$item)) {
                return [string]$item
            }
        }

        return $null
    }

    $text = [string]$Value
    if ([string]::IsNullOrWhiteSpace($text)) {
        return $null
    }

    return $text
}

function Normalize-BaseUrl {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Url
    )

    $normalized = $Url.Trim().TrimEnd('/')

    if ($normalized.EndsWith('/api')) {
        $normalized = $normalized.Substring(0, $normalized.Length - 4)
    }

    return $normalized
}

function Get-CurrentTimezoneOffsetMinutes {
    return [int]([TimeZoneInfo]::Local.GetUtcOffset((Get-Date)).TotalMinutes)
}

function ConvertTo-EbkApiUrl {
    param(
        [Parameter(Mandatory = $true)]
        [string]$BaseUrl,
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    return "$BaseUrl/api/$Path"
}

function ConvertTo-EbkQueryString {
    param(
        [hashtable]$Parameters
    )

    if (-not $Parameters -or $Parameters.Count -lt 1) {
        return ''
    }

    $pairs = New-Object System.Collections.Generic.List[string]

    foreach ($key in $Parameters.Keys) {
        $value = $Parameters[$key]

        if ($null -eq $value) {
            continue
        }

        $text = [string]$value
        if ($text.Length -lt 1) {
            continue
        }

        $encodedKey = [uri]::EscapeDataString($key)
        $encodedValue = [uri]::EscapeDataString($text)
        $pairs.Add("$encodedKey=$encodedValue")
    }

    if ($pairs.Count -lt 1) {
        return ''
    }

    return '?' + ($pairs -join '&')
}

function ConvertFrom-EbkApiError {
    param(
        [System.Management.Automation.ErrorRecord]$ErrorRecord,
        [string]$Method,
        [string]$Url
    )

    $body = $ErrorRecord.ErrorDetails.Message
    if ([string]::IsNullOrWhiteSpace($body)) {
        $body = $ErrorRecord.Exception.Message
    }

    try {
        $parsed = $body | ConvertFrom-Json -ErrorAction Stop
        if ($parsed.errorMessage) {
            if ($parsed.errorCode) {
                return "ezBookkeeping API $Method $Url failed ($($parsed.errorCode)): $($parsed.errorMessage)"
            }

            return "ezBookkeeping API $Method $Url failed: $($parsed.errorMessage)"
        }
    } catch {
        # Fall back to the raw body below.
    }

    return "ezBookkeeping API $Method $Url failed: $body"
}

function Invoke-EbkApi {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet('Get', 'Post')]
        [string]$Method,

        [Parameter(Mandatory = $true)]
        [string]$Path,

        [hashtable]$Query,
        [object]$Body,
        [string]$Token,
        [switch]$NoAuth
    )

    $configBaseUrl = Get-ConfiguredValue -ExplicitValue $BaseUrl -EnvName 'EBKTOOL_SERVER_BASEURL'
    if ([string]::IsNullOrWhiteSpace($configBaseUrl)) {
        throw "Set EBKTOOL_SERVER_BASEURL or pass -BaseUrl."
    }

    $normalizedBaseUrl = Normalize-BaseUrl -Url $configBaseUrl
    $url = ConvertTo-EbkApiUrl -BaseUrl $normalizedBaseUrl -Path $Path
    $url += ConvertTo-EbkQueryString -Parameters $Query

    $headers = @{
        Accept = 'application/json'
        'Accept-Language' = Get-ConfiguredValue -ExplicitValue $AcceptLanguage -EnvName 'EBKTOOL_ACCEPT_LANGUAGE' -DefaultValue 'ru'
        'X-Timezone-Offset' = (Get-CurrentTimezoneOffsetMinutes).ToString()
    }

    if (-not $NoAuth) {
        $tokenValue = $script:CurrentToken
        if ([string]::IsNullOrWhiteSpace($tokenValue)) {
            $tokenValue = Get-ConfiguredValue -ExplicitValue $Token -EnvName 'EBKTOOL_TOKEN'
        }

        if ([string]::IsNullOrWhiteSpace($tokenValue)) {
            throw "No API token is available for $Method $Path."
        }

        $headers['Authorization'] = "Bearer $tokenValue"
    }

    $invokeParams = @{
        Method = $Method
        Uri = $url
        Headers = $headers
        ErrorAction = 'Stop'
    }

    if ($Method -eq 'Post') {
        $invokeParams['ContentType'] = 'application/json'
        if ($null -ne $Body) {
            $invokeParams['Body'] = ($Body | ConvertTo-Json -Depth 20 -Compress)
        }
    }

    try {
        return Invoke-RestMethod @invokeParams
    } catch {
        throw (ConvertFrom-EbkApiError -ErrorRecord $_ -Method $Method -Url $url)
    }
}

function ConvertTo-EbkAmountInt {
    param(
        [Parameter(Mandatory = $true)]
        [string]$AmountText
    )

    $value = $AmountText.Trim()
    if ($value.Length -lt 1) {
        throw "Amount cannot be empty."
    }

    $sign = 1
    if ($value.StartsWith('-')) {
        $sign = -1
        $value = $value.Substring(1)
    } elseif ($value.StartsWith('+')) {
        $value = $value.Substring(1)
    }

    $value = $value.Replace(',', '')
    if ($value -notmatch '^\d+(\.\d{1,2})?$') {
        throw "Invalid amount value '$AmountText'."
    }

    $parts = $value.Split('.')
    $major = [int64]$parts[0]
    $minor = 0

    if ($parts.Count -gt 1) {
        $decimalPart = $parts[1]
        if ($decimalPart.Length -eq 1) {
            $decimalPart += '0'
        }
        $minor = [int64]$decimalPart
    }

    return $sign * (($major * 100) + $minor)
}

function Format-EbkAmount {
    param(
        [Parameter(Mandatory = $true)]
        [int64]$AmountValue
    )

    $negative = $AmountValue -lt 0
    $absolute = [math]::Abs($AmountValue)
    $major = [math]::Floor($absolute / 100)
    $minor = $absolute % 100
    $text = '{0}.{1:00}' -f $major, $minor

    if ($negative) {
        return "-$text"
    }

    return $text
}

function ConvertTo-EbkUnixMilliseconds {
    param(
        [string]$Value
    )

    if ([string]::IsNullOrWhiteSpace($Value)) {
        return $null
    }

    $trimmed = $Value.Trim()
    if ($trimmed -match '^\d+$') {
        $number = [int64]$trimmed
        if ($trimmed.Length -le 10) {
            return $number * 1000
        }

        return $number
    }

    $dateTime = [DateTimeOffset]::Parse($trimmed)
    return $dateTime.ToUnixTimeMilliseconds()
}

function ConvertTo-EbkUnixSeconds {
    param(
        [string]$Value
    )

    if ([string]::IsNullOrWhiteSpace($Value)) {
        return $null
    }

    $trimmed = $Value.Trim()
    if ($trimmed -match '^\d+$') {
        $number = [int64]$trimmed
        if ($trimmed.Length -gt 10) {
            return [int64]($number / 1000)
        }

        return $number
    }

    $dateTime = [DateTimeOffset]::Parse($trimmed)
    return $dateTime.ToUnixTimeSeconds()
}

function ConvertTo-EbkDateTimeOffset {
    param(
        [string]$Value
    )

    if ([string]::IsNullOrWhiteSpace($Value)) {
        return [DateTimeOffset]::Now
    }

    $trimmed = $Value.Trim()
    if ($trimmed -match '^\d+$') {
        $number = [int64]$trimmed
        if ($trimmed.Length -gt 10) {
            return [DateTimeOffset]::FromUnixTimeMilliseconds($number)
        }

        return [DateTimeOffset]::FromUnixTimeSeconds($number)
    }

    return [DateTimeOffset]::Parse($trimmed)
}

function Format-EbkDateTime {
    param(
        [Parameter(Mandatory = $true)]
        [int64]$UnixMilliseconds,

        [Parameter(Mandatory = $true)]
        [int]$OffsetMinutes
    )

    $offset = [TimeSpan]::FromMinutes($OffsetMinutes)
    return [DateTimeOffset]::FromUnixTimeMilliseconds($UnixMilliseconds).ToOffset($offset).ToString('yyyy-MM-dd HH:mm:ss zzz')
}

function Get-TransactionTypeId {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Value
    )

    $normalized = $Value.Trim().ToLowerInvariant()
    switch ($normalized) {
        '1' { return 1 }
        'balance' { return 1 }
        'modify-balance' { return 1 }
        'modify balance' { return 1 }
        'modify_balance' { return 1 }
        '2' { return 2 }
        'income' { return 2 }
        '3' { return 3 }
        'expense' { return 3 }
        '4' { return 4 }
        'transfer' { return 4 }
        default { throw "Unknown transaction type '$Value'. Use balance, income, expense, or transfer." }
    }
}

function Get-TransactionTypeName {
    param(
        [int]$Value
    )

    switch ($Value) {
        1 { return 'Modify Balance' }
        2 { return 'Income' }
        3 { return 'Expense' }
        4 { return 'Transfer' }
        default { return "Unknown ($Value)" }
    }
}

function Get-AccountCategoryName {
    param(
        [int]$Value
    )

    switch ($Value) {
        1 { return 'Cash' }
        2 { return 'Checking Account' }
        3 { return 'Credit Card' }
        4 { return 'Virtual Account' }
        5 { return 'Debt Account' }
        6 { return 'Receivables' }
        7 { return 'Investment Account' }
        8 { return 'Savings Account' }
        9 { return 'Certificate of Deposit' }
        default { return "Unknown ($Value)" }
    }
}

function Get-AccountTypeName {
    param(
        [int]$Value
    )

    switch ($Value) {
        1 { return 'Single Account' }
        2 { return 'Multiple Sub-accounts' }
        default { return "Unknown ($Value)" }
    }
}

function Get-CategoryTypeName {
    param(
        [int]$Value
    )

    switch ($Value) {
        1 { return 'Income' }
        2 { return 'Expense' }
        3 { return 'Transfer' }
        default { return "Unknown ($Value)" }
    }
}

function Flatten-Accounts {
    param(
        [Parameter(Mandatory = $true)]
        [object[]]$Accounts,

        [string]$ParentPath = ''
    )

    $rows = New-Object System.Collections.Generic.List[object]

    foreach ($account in @($Accounts)) {
        if ($null -eq $account) {
            continue
        }

        $path = if ($ParentPath) { "$ParentPath / $($account.name)" } else { [string]$account.name }
        $rows.Add([pscustomobject]@{
            id = [string]$account.id
            path = $path
            name = [string]$account.name
            parentId = [string]$account.parentId
            categoryId = [string]$account.category
            category = Get-AccountCategoryName -Value ([int]$account.category)
            typeId = [string]$account.type
            type = Get-AccountTypeName -Value ([int]$account.type)
            currency = [string]$account.currency
            balance = $(if ([string]::IsNullOrWhiteSpace([string]$account.currency) -or [string]$account.currency -eq '---') {
                Format-EbkAmount -AmountValue ([int64]$account.balance)
            } else {
                '{0} {1}' -f (Format-EbkAmount -AmountValue ([int64]$account.balance)), [string]$account.currency
            })
            hidden = [bool]$account.hidden
            comment = [string]$account.comment
            raw = $account
        })

        if ($account.subAccounts) {
            $childRows = Flatten-Accounts -Accounts @($account.subAccounts) -ParentPath $path
            foreach ($child in $childRows) {
                $rows.Add($child)
            }
        }
    }

    return $rows.ToArray()
}

function Flatten-Categories {
    param(
        [Parameter(Mandatory = $true)]
        [object]$CategoryResponse
    )

    $rows = New-Object System.Collections.Generic.List[object]

    foreach ($group in $CategoryResponse.PSObject.Properties) {
        $typeValue = 0
        if (-not [int]::TryParse($group.Name, [ref]$typeValue)) {
            continue
        }

        foreach ($category in @($group.Value)) {
            if ($null -eq $category) {
                continue
            }

            $rows.AddRange(@(Flatten-CategoryNode -Category $category -ParentPath '' -CategoryType $typeValue))
        }
    }

    return $rows.ToArray()
}

function Flatten-CategoryNode {
    param(
        [Parameter(Mandatory = $true)]
        [object]$Category,

        [string]$ParentPath = '',
        [int]$CategoryType = 0
    )

    $rows = New-Object System.Collections.Generic.List[object]
    $path = if ($ParentPath) { "$ParentPath / $($Category.name)" } else { [string]$Category.name }

    $rows.Add([pscustomobject]@{
        id = [string]$Category.id
        path = $path
        name = [string]$Category.name
        parentId = [string]$Category.parentId
        typeId = $(if ($CategoryType -gt 0) { $CategoryType } else { [int]$Category.type })
        type = $(if ($CategoryType -gt 0) { Get-CategoryTypeName -Value $CategoryType } else { Get-CategoryTypeName -Value ([int]$Category.type) })
        hidden = [bool]$Category.hidden
        comment = [string]$Category.comment
        raw = $Category
    })

    if ($Category.subCategories) {
        foreach ($child in @($Category.subCategories)) {
            if ($null -ne $child) {
                $childType = if ($CategoryType -gt 0) { $CategoryType } else { [int]$Category.type }
                $rows.AddRange(@(Flatten-CategoryNode -Category $child -ParentPath $path -CategoryType $childType))
            }
        }
    }

    return $rows.ToArray()
}

function Get-FlatAccounts {
    if ($null -ne $script:FlatAccountsCache) {
        return $script:FlatAccountsCache
    }

    $response = Invoke-EbkApi -Method Get -Path 'v1/accounts/list.json'
    $script:FlatAccountsCache = Flatten-Accounts -Accounts @($response.result)
    return $script:FlatAccountsCache
}

function Get-FlatCategories {
    if ($null -ne $script:FlatCategoriesCache) {
        return $script:FlatCategoriesCache
    }

    $response = Invoke-EbkApi -Method Get -Path 'v1/transaction/categories/list.json'
    $script:FlatCategoriesCache = Flatten-Categories -CategoryResponse $response.result
    return $script:FlatCategoriesCache
}

function Get-FlatTags {
    if ($null -ne $script:FlatTagsCache) {
        return $script:FlatTagsCache
    }

    $response = Invoke-EbkApi -Method Get -Path 'v1/transaction/tags/list.json'
    $rows = New-Object System.Collections.Generic.List[object]

    foreach ($tag in @($response.result)) {
        if ($null -eq $tag) {
            continue
        }

        $rows.Add([pscustomobject]@{
            id = [string]$tag.id
            name = [string]$tag.name
            groupId = [string]$tag.groupId
            displayOrder = [int]$tag.displayOrder
            hidden = [bool]$tag.hidden
            raw = $tag
        })
    }

    $script:FlatTagsCache = $rows.ToArray()
    return $script:FlatTagsCache
}

function Resolve-AccountReference {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Reference
    )

    $accounts = Get-FlatAccounts
    $trimmed = $Reference.Trim()

    if ($trimmed -match '^\d+$') {
        $byId = @($accounts | Where-Object { $_.id -eq $trimmed })
        if ($byId.Count -eq 1) {
            return $byId[0]
        }
    }

    $visibleAccounts = @($accounts | Where-Object { -not $_.hidden })

    $pathMatches = @($visibleAccounts | Where-Object { $_.path -eq $trimmed })
    if ($pathMatches.Count -eq 1) {
        return $pathMatches[0]
    }

    $nameMatches = @($visibleAccounts | Where-Object { $_.name -eq $trimmed })
    if ($nameMatches.Count -eq 1) {
        return $nameMatches[0]
    }

    if ($pathMatches.Count -gt 1 -or $nameMatches.Count -gt 1) {
        $candidates = @($pathMatches + $nameMatches | Sort-Object id -Unique | ForEach-Object { $_.path })
        throw "Account reference '$Reference' is ambiguous. Use the account ID instead. Candidates: $($candidates -join ', ')"
    }

    throw "Account '$Reference' was not found."
}

function Resolve-CategoryReference {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Reference,

        [int]$TypeFilter = 0,
        [switch]$RequireLeaf
    )

    $categories = Get-FlatCategories
    $trimmed = $Reference.Trim()

    if ($TypeFilter -gt 0) {
        $categories = @($categories | Where-Object { [int]$_.typeId -eq $TypeFilter })
    }

    if ($RequireLeaf) {
        $categories = @($categories | Where-Object { [string]$_.parentId -ne '0' -and [string]$_.parentId -ne '' })
    }

    if ($trimmed -match '^\d+$') {
        $byId = @($categories | Where-Object { $_.id -eq $trimmed })
        if ($byId.Count -eq 1) {
            return $byId[0]
        }
    }

    $visibleCategories = @($categories | Where-Object { -not $_.hidden })

    $pathMatches = @($visibleCategories | Where-Object { $_.path -eq $trimmed })
    if ($pathMatches.Count -eq 1) {
        return $pathMatches[0]
    }

    $nameMatches = @($visibleCategories | Where-Object { $_.name -eq $trimmed })
    if ($nameMatches.Count -eq 1) {
        return $nameMatches[0]
    }

    if ($pathMatches.Count -gt 1 -or $nameMatches.Count -gt 1) {
        $candidates = @($pathMatches + $nameMatches | Sort-Object id -Unique | ForEach-Object { $_.path })
        throw "Category reference '$Reference' is ambiguous. Use the category ID instead. Candidates: $($candidates -join ', ')"
    }

    throw "Category '$Reference' was not found."
}

function Resolve-TagReference {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Reference
    )

    $tags = Get-FlatTags
    $trimmed = $Reference.Trim()

    if ($trimmed -match '^\d+$') {
        $byId = @($tags | Where-Object { $_.id -eq $trimmed })
        if ($byId.Count -eq 1) {
            return $byId[0]
        }
    }

    $visibleTags = @($tags | Where-Object { -not $_.hidden })
    $matches = @($visibleTags | Where-Object { $_.name -eq $trimmed })

    if ($matches.Count -eq 1) {
        return $matches[0]
    }

    if ($matches.Count -gt 1) {
        $candidates = @($matches | ForEach-Object { $_.name })
        throw "Tag reference '$Reference' is ambiguous. Use the tag ID instead. Candidates: $($candidates -join ', ')"
    }

    throw "Tag '$Reference' was not found."
}

function Test-IsTokenAuthenticationError {
    param(
        [string]$Message
    )

    if ([string]::IsNullOrWhiteSpace($Message)) {
        return $false
    }

    return ($Message -match '202001|202002|202003|202004|202012|unauthorized access|current token is invalid|current token is expired|current token type is invalid|token is empty')
}

function Get-ResolvedIdList {
    param(
        [string[]]$DirectIds,
        [string[]]$Names,
        [scriptblock]$Resolver
    )

    $resolved = New-Object System.Collections.Generic.List[string]

    foreach ($id in @($DirectIds)) {
        if ([string]::IsNullOrWhiteSpace($id)) {
            continue
        }

        $resolved.Add($id.Trim())
    }

    foreach ($name in @($Names)) {
        if ([string]::IsNullOrWhiteSpace($name)) {
            continue
        }

        $item = & $Resolver $name
        $resolved.Add([string]$item.id)
    }

    return @($resolved | Sort-Object -Unique)
}

function ConvertTo-TransactionRow {
    param(
        [Parameter(Mandatory = $true)]
        [object]$Transaction
    )

    $sourceAccountName = if ($Transaction.sourceAccount) { [string]$Transaction.sourceAccount.name } else { [string]$Transaction.sourceAccountId }
    $destinationAccountName = if ($Transaction.destinationAccount) { [string]$Transaction.destinationAccount.name } else { [string]$Transaction.destinationAccountId }
    $categoryName = if ($Transaction.category) { [string]$Transaction.category.name } else { [string]$Transaction.categoryId }
    $tagNames = if ($Transaction.tags) { (@($Transaction.tags) | ForEach-Object { $_.name }) -join ', ' } else { '' }
    $sourceCurrency = if ($Transaction.sourceAccount -and $Transaction.sourceAccount.currency -and $Transaction.sourceAccount.currency -ne '---') { [string]$Transaction.sourceAccount.currency } else { '' }
    $destinationCurrency = if ($Transaction.destinationAccount -and $Transaction.destinationAccount.currency -and $Transaction.destinationAccount.currency -ne '---') { [string]$Transaction.destinationAccount.currency } else { '' }
    $sourceAmount = if ($Transaction.hideAmount) { '<hidden>' } else { Format-EbkAmount -AmountValue ([int64]$Transaction.sourceAmount) }
    $destinationAmount = if ($Transaction.hideAmount -or [string]::IsNullOrWhiteSpace([string]$Transaction.destinationAmount)) { '' } else { Format-EbkAmount -AmountValue ([int64]$Transaction.destinationAmount) }

    if ($sourceCurrency) {
        $sourceAmount = "$sourceAmount $sourceCurrency"
    }

    if ($destinationAmount -and $destinationCurrency) {
        $destinationAmount = "$destinationAmount $destinationCurrency"
    }

    return [pscustomobject]@{
        id = [string]$Transaction.id
        timeSequenceId = [string]$Transaction.timeSequenceId
        time = Format-EbkDateTime -UnixMilliseconds ([int64]$Transaction.time * 1000) -OffsetMinutes ([int]$Transaction.utcOffset)
        type = Get-TransactionTypeName -Value ([int]$Transaction.type)
        category = $categoryName
        sourceAccount = $sourceAccountName
        sourceAmount = $sourceAmount
        destinationAccount = $destinationAccountName
        destinationAmount = $destinationAmount
        tags = $tagNames
        comment = [string]$Transaction.comment
        editable = [bool]$Transaction.editable
        hideAmount = [bool]$Transaction.hideAmount
    }
}

function ConvertTo-AccountRow {
    param(
        [Parameter(Mandatory = $true)]
        [object]$Account
    )

    return [pscustomobject]@{
        id = [string]$Account.id
        path = [string]$Account.path
        name = [string]$Account.name
        parentId = [string]$Account.parentId
        category = [string]$Account.category
        categoryName = [string]$Account.category
        type = [string]$Account.type
        typeName = [string]$Account.type
        currency = [string]$Account.currency
        balance = [string]$Account.balance
        hidden = [bool]$Account.hidden
        comment = [string]$Account.comment
    }
}

function ConvertTo-CategoryRow {
    param(
        [Parameter(Mandatory = $true)]
        [object]$Category
    )

    return [pscustomobject]@{
        id = [string]$Category.id
        path = [string]$Category.path
        name = [string]$Category.name
        parentId = [string]$Category.parentId
        type = [string]$Category.type
        typeName = [string]$Category.type
        hidden = [bool]$Category.hidden
        comment = [string]$Category.comment
    }
}

function ConvertTo-TagRow {
    param(
        [Parameter(Mandatory = $true)]
        [object]$Tag
    )

    return [pscustomobject]@{
        id = [string]$Tag.id
        name = [string]$Tag.name
        groupId = [string]$Tag.groupId
        displayOrder = [int]$Tag.displayOrder
        hidden = [bool]$Tag.hidden
    }
}

function Invoke-WithSession {
    param(
        [Parameter(Mandatory = $true)]
        [scriptblock]$ScriptBlock
    )

    $directToken = Get-ConfiguredValue -ExplicitValue $Token -EnvName 'EBKTOOL_TOKEN'
    $loginNameValue = Get-ConfiguredValue -ExplicitValue $LoginName -EnvName 'EBKTOOL_LOGIN_NAME'
    $passwordValue = Get-ConfiguredValue -ExplicitValue $Password -EnvName 'EBKTOOL_PASSWORD'
    $hasPasswordCredentials = -not [string]::IsNullOrWhiteSpace($loginNameValue) -and -not [string]::IsNullOrWhiteSpace($passwordValue)
    $sessionNeedsLogout = $false
    $retryWithPassword = $false

    try {
        if (-not [string]::IsNullOrWhiteSpace($directToken)) {
            $script:CurrentToken = $directToken
            $script:CurrentTokenNeedsLogout = $false

            try {
                return & $ScriptBlock
            } catch {
                if ($hasPasswordCredentials -and (Test-IsTokenAuthenticationError -Message $_.Exception.Message)) {
                    $retryWithPassword = $true
                } else {
                    throw
                }
            } finally {
                $script:CurrentToken = $null
                $script:CurrentTokenNeedsLogout = $false
                $script:FlatAccountsCache = $null
                $script:FlatCategoriesCache = $null
                $script:FlatTagsCache = $null
            }
        }

        if (-not $hasPasswordCredentials) {
            throw "Set EBKTOOL_LOGIN_NAME and EBKTOOL_PASSWORD or provide EBKTOOL_TOKEN."
        }

        $retryWithPassword = $true
    } catch {
        throw
    }

    if (-not $retryWithPassword) {
        return
    }

    $loginResponse = Invoke-EbkApi -Method Post -Path 'authorize.json' -Body @{
        loginName = $loginNameValue
        password = $passwordValue
    } -NoAuth

    $sessionToken = [string]$loginResponse.result.token
    if ([string]::IsNullOrWhiteSpace($sessionToken)) {
        throw "Login did not return an access token."
    }

    if ($loginResponse.result.need2FA) {
        $passcodeValue = Get-ConfiguredValue -ExplicitValue $Passcode -EnvName 'EBKTOOL_2FA_PASSCODE'
        $recoveryCodeValue = Get-ConfiguredValue -ExplicitValue $RecoveryCode -EnvName 'EBKTOOL_2FA_RECOVERY_CODE'

        if (-not [string]::IsNullOrWhiteSpace($passcodeValue)) {
            $twoFactorResponse = Invoke-EbkApi -Method Post -Path '2fa/authorize.json' -Token $sessionToken -Body @{
                passcode = $passcodeValue
            }
            $sessionToken = [string]$twoFactorResponse.result.token
        } elseif (-not [string]::IsNullOrWhiteSpace($recoveryCodeValue)) {
            $twoFactorResponse = Invoke-EbkApi -Method Post -Path '2fa/recovery.json' -Token $sessionToken -Body @{
                recoveryCode = $recoveryCodeValue
            }
            $sessionToken = [string]$twoFactorResponse.result.token
        } else {
            throw 'Login requires 2FA. Set EBKTOOL_2FA_PASSCODE or EBKTOOL_2FA_RECOVERY_CODE.'
        }
    }

    $script:CurrentToken = $sessionToken
    $script:CurrentTokenNeedsLogout = $true

    try {
        return & $ScriptBlock
    } finally {
        if ($script:CurrentTokenNeedsLogout -and -not $SkipLogout) {
            try {
                [void](Invoke-EbkApi -Method Get -Path 'logout.json')
            } catch {
                # Ignore logout failures, the command already completed.
            }
        }

        $script:CurrentToken = $null
        $script:CurrentTokenNeedsLogout = $false
        $script:FlatAccountsCache = $null
        $script:FlatCategoriesCache = $null
        $script:FlatTagsCache = $null
    }
}

function Invoke-AccountsCommand {
    $response = Invoke-EbkApi -Method Get -Path 'v1/accounts/list.json'

    if ($Json) {
        return $response.result
    }

    $rows = Flatten-Accounts -Accounts @($response.result)
    return @($rows | ForEach-Object { ConvertTo-AccountRow -Account $_ })
}

function Invoke-CategoriesCommand {
    $response = Invoke-EbkApi -Method Get -Path 'v1/transaction/categories/list.json'

    if ($Json) {
        return $response.result
    }

    $rows = Flatten-Categories -CategoryResponse $response.result
    return @($rows | ForEach-Object { ConvertTo-CategoryRow -Category $_ })
}

function Invoke-TagsCommand {
    $response = Invoke-EbkApi -Method Get -Path 'v1/transaction/tags/list.json'

    if ($Json) {
        return $response.result
    }

    return @($response.result | ForEach-Object { ConvertTo-TagRow -Tag $_ })
}

function Invoke-VersionCommand {
    $response = Invoke-EbkApi -Method Get -Path 'v1/systems/version.json'

    if ($Json) {
        return $response.result
    }

    return [pscustomobject]@{
        version = [string]$response.result.version
        commitHash = [string]$response.result.commitHash
    }
}

function Invoke-TransactionsListCommand {
    $query = @{
        count = $Count
        page = $Page
        with_count = [bool]$WithCount
        with_pictures = [bool]$WithPictures
        trim_account = [bool]$TrimAccount
        trim_category = [bool]$TrimCategory
        trim_tag = [bool]$TrimTag
    }

    if (-not [string]::IsNullOrWhiteSpace($Type)) {
        $query['type'] = Get-TransactionTypeId -Value $Type
    }

    $accountIdList = Get-ResolvedIdList -DirectIds $AccountIds -Names $Account -Resolver {
        param($reference)
        Resolve-AccountReference -Reference $reference
    }
    if ($accountIdList.Count -gt 0) {
        $query['account_ids'] = ($accountIdList -join ',')
    }

    $categoryIdList = Get-ResolvedIdList -DirectIds $CategoryIds -Names $Category -Resolver {
        param($reference)
        Resolve-CategoryReference -Reference $reference
    }
    if ($categoryIdList.Count -gt 0) {
        $query['category_ids'] = ($categoryIdList -join ',')
    }

    if (-not [string]::IsNullOrWhiteSpace($TagFilter)) {
        $query['tag_filter'] = $TagFilter
    } else {
        $tagIdList = Get-ResolvedIdList -DirectIds $TagIds -Names $Tags -Resolver {
            param($reference)
            Resolve-TagReference -Reference $reference
        }
        if ($tagIdList.Count -gt 0) {
            $query['tag_filter'] = '0:' + ($tagIdList -join ',')
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($AmountFilter)) {
        $query['amount_filter'] = $AmountFilter
    }

    if (-not [string]::IsNullOrWhiteSpace($Keyword)) {
        $query['keyword'] = $Keyword
    }

    if (-not [string]::IsNullOrWhiteSpace($MaxTime)) {
        $query['max_time'] = ConvertTo-EbkUnixMilliseconds -Value $MaxTime
    }

    if (-not [string]::IsNullOrWhiteSpace($MinTime)) {
        $query['min_time'] = ConvertTo-EbkUnixMilliseconds -Value $MinTime
    }

    $response = Invoke-EbkApi -Method Get -Path 'v1/transactions/list.json' -Query $query

    if ($Json) {
        return $response.result
    }

    $items = @($response.result.items | ForEach-Object { ConvertTo-TransactionRow -Transaction $_ })

    if ($WithCount) {
        Write-Host ("Total count: {0}" -f $response.result.totalCount)
        if ($response.result.nextTimeSequenceId) {
            Write-Host ("Next cursor: {0}" -f $response.result.nextTimeSequenceId)
        }
    }

    return $items
}

function Invoke-TransactionsAllCommand {
    $query = @{
        with_pictures = [bool]$WithPictures
        trim_account = [bool]$TrimAccount
        trim_category = [bool]$TrimCategory
        trim_tag = [bool]$TrimTag
    }

    if (-not [string]::IsNullOrWhiteSpace($Type)) {
        $query['type'] = Get-TransactionTypeId -Value $Type
    }

    $accountIdList = Get-ResolvedIdList -DirectIds $AccountIds -Names $Account -Resolver {
        param($reference)
        Resolve-AccountReference -Reference $reference
    }
    if ($accountIdList.Count -gt 0) {
        $query['account_ids'] = ($accountIdList -join ',')
    }

    $categoryIdList = Get-ResolvedIdList -DirectIds $CategoryIds -Names $Category -Resolver {
        param($reference)
        Resolve-CategoryReference -Reference $reference
    }
    if ($categoryIdList.Count -gt 0) {
        $query['category_ids'] = ($categoryIdList -join ',')
    }

    if (-not [string]::IsNullOrWhiteSpace($TagFilter)) {
        $query['tag_filter'] = $TagFilter
    } else {
        $tagIdList = Get-ResolvedIdList -DirectIds $TagIds -Names $Tags -Resolver {
            param($reference)
            Resolve-TagReference -Reference $reference
        }
        if ($tagIdList.Count -gt 0) {
            $query['tag_filter'] = '0:' + ($tagIdList -join ',')
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($AmountFilter)) {
        $query['amount_filter'] = $AmountFilter
    }

    if (-not [string]::IsNullOrWhiteSpace($Keyword)) {
        $query['keyword'] = $Keyword
    }

    if (-not [string]::IsNullOrWhiteSpace($StartTime)) {
        $query['start_time'] = ConvertTo-EbkUnixSeconds -Value $StartTime
    }

    if (-not [string]::IsNullOrWhiteSpace($EndTime)) {
        $query['end_time'] = ConvertTo-EbkUnixSeconds -Value $EndTime
    }

    $response = Invoke-EbkApi -Method Get -Path 'v1/transactions/list/all.json' -Query $query

    if ($Json) {
        return $response.result
    }

    return @($response.result | ForEach-Object { ConvertTo-TransactionRow -Transaction $_ })
}

function Invoke-TransactionsGetCommand {
    if ([string]::IsNullOrWhiteSpace($Id)) {
        throw "Set -Id for transactions get."
    }

    $query = @{
        id = $Id
        with_pictures = [bool]$WithPictures
        trim_account = [bool]$TrimAccount
        trim_category = [bool]$TrimCategory
        trim_tag = [bool]$TrimTag
    }

    $response = Invoke-EbkApi -Method Get -Path 'v1/transactions/get.json' -Query $query

    if ($Json) {
        return $response.result
    }

    return ConvertTo-TransactionRow -Transaction $response.result
}

function Invoke-TransactionsAddCommand {
    if ([string]::IsNullOrWhiteSpace($Type)) {
        throw "Set -Type for transactions add."
    }

    $sourceAccountReference = Get-FirstStringValue -Value $Account
    $sourceAccountIdReference = Get-FirstStringValue -Value $AccountIds

    if ([string]::IsNullOrWhiteSpace($sourceAccountReference) -and [string]::IsNullOrWhiteSpace($sourceAccountIdReference)) {
        throw "Set -Account or -AccountIds for transactions add."
    }

    $transactionTypeId = Get-TransactionTypeId -Value $Type
    $transactionTime = ConvertTo-EbkDateTimeOffset -Value $Time
    $utcOffsetValue = if ($UtcOffset.HasValue) { [int]$UtcOffset.Value } else { [int]$transactionTime.Offset.TotalMinutes }
    $sourceAmountValue = ConvertTo-EbkAmountInt -AmountText $Amount
    $sourceAccountReference = if (-not [string]::IsNullOrWhiteSpace($sourceAccountReference)) { $sourceAccountReference } else { $sourceAccountIdReference }
    $sourceAccount = Resolve-AccountReference -Reference $sourceAccountReference

    $payload = @{
        type = $transactionTypeId
        time = $transactionTime.ToUnixTimeSeconds()
        utcOffset = $utcOffsetValue
        sourceAccountId = [string]$sourceAccount.id
        sourceAmount = $sourceAmountValue
        hideAmount = [bool]$HideAmount
        comment = if ($null -ne $Comment) { $Comment } else { '' }
    }

    if ($GeoLocation) {
        $geoParts = $GeoLocation.Split(',')
        if ($geoParts.Count -ne 2) {
            throw "GeoLocation must use the form longitude,latitude."
        }

        $longitude = [double]::Parse($geoParts[0].Trim())
        $latitude = [double]::Parse($geoParts[1].Trim())
        $payload['geoLocation'] = @{
            longitude = $longitude
            latitude = $latitude
        }
    }

    $tagIdList = Get-ResolvedIdList -DirectIds $TagIds -Names $Tags -Resolver {
        param($reference)
        Resolve-TagReference -Reference $reference
    }
    if ($tagIdList.Count -gt 0) {
        $payload['tagIds'] = @($tagIdList)
    }

    switch ($transactionTypeId) {
        1 {
            $categoryReference = Get-FirstStringValue -Value $Category
            $categoryIdReference = Get-FirstStringValue -Value $CategoryIds
            if (-not [string]::IsNullOrWhiteSpace($categoryReference) -or -not [string]::IsNullOrWhiteSpace($categoryIdReference)) {
                throw "Category is not valid for balance modification transactions."
            }
        }
        default {
            $categoryReference = Get-FirstStringValue -Value $Category
            $categoryIdReference = Get-FirstStringValue -Value $CategoryIds

            if ([string]::IsNullOrWhiteSpace($categoryReference) -and [string]::IsNullOrWhiteSpace($categoryIdReference)) {
                throw "Set -Category or -CategoryIds for income, expense, and transfer transactions."
            }

            $requiredCategoryType = if ($transactionTypeId -eq 2) { 1 } elseif ($transactionTypeId -eq 3) { 2 } else { 3 }
            $categoryReference = if (-not [string]::IsNullOrWhiteSpace($categoryReference)) { $categoryReference } else { $categoryIdReference }
            $category = Resolve-CategoryReference -Reference $categoryReference -TypeFilter $requiredCategoryType -RequireLeaf
            $payload['categoryId'] = [string]$category.id
        }
    }

    switch ($transactionTypeId) {
        4 {
            $destinationAccountReference = Get-FirstStringValue -Value $DestinationAccount
            if ([string]::IsNullOrWhiteSpace($destinationAccountReference)) {
                throw "Set -DestinationAccount for transfer transactions."
            }

            $destinationAccount = Resolve-AccountReference -Reference $destinationAccountReference
            $destinationAmountValue = if ([string]::IsNullOrWhiteSpace($DestinationAmount)) { $sourceAmountValue } else { ConvertTo-EbkAmountInt -AmountText $DestinationAmount }

            $payload['destinationAccountId'] = [string]$destinationAccount.id
            $payload['destinationAmount'] = $destinationAmountValue
        }
        default {
            if (-not [string]::IsNullOrWhiteSpace((Get-FirstStringValue -Value $DestinationAccount))) {
                throw "DestinationAccount is only valid for transfer transactions."
            }

            if (-not [string]::IsNullOrWhiteSpace($DestinationAmount)) {
                throw "DestinationAmount is only valid for transfer transactions."
            }
        }
    }

    $response = Invoke-EbkApi -Method Post -Path 'v1/transactions/add.json' -Body $payload

    if ($Json) {
        return $response.result
    }

    return ConvertTo-TransactionRow -Transaction $response.result
}

function Invoke-EbkCommand {
    switch ($Command.ToLowerInvariant()) {
        'version' {
            return Invoke-VersionCommand
        }
        'accounts' {
            return Invoke-AccountsCommand
        }
        'categories' {
            return Invoke-CategoriesCommand
        }
        'tags' {
            return Invoke-TagsCommand
        }
        'transactions' {
            switch ($Action.ToLowerInvariant()) {
                'list' { return Invoke-TransactionsListCommand }
                'all' { return Invoke-TransactionsAllCommand }
                'get' { return Invoke-TransactionsGetCommand }
                'add' { return Invoke-TransactionsAddCommand }
                default { throw "Unknown transactions action '$Action'. Use list, all, get, or add." }
            }
        }
        default {
            throw "Unknown command '$Command'."
        }
    }
}

$repoDotEnv = Join-Path $PSScriptRoot '.env'
Import-DotEnvFile -Path $repoDotEnv

if ($Help) {
    Write-Usage
    exit 0
}

try {
    $result = Invoke-WithSession -ScriptBlock { Invoke-EbkCommand }

    if ($Json) {
        $result | ConvertTo-Json -Depth 20
    } else {
        $result
    }
} catch {
    Write-Error $_.Exception.Message
    exit 1
}
