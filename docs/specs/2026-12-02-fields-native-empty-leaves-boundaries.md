# Fields native import of empty leaves

The recursive value codec stores an unset optional leaf as an explicit null node and native export preserves that value. Native entity and Options Page import must preserve this representation during staging, publication, and later re-export on D1 and PostgreSQL. A null optional leaf has no concrete value to validate or resolve, including at a nested group, repeater row, or flexible layout path.

Apply the rule to the materialized leaf values in these two native import sections and to current values restored from verified Fields backups on D1 and PostgreSQL. Required leaves retain their existing descriptor validation and missing-field checks. Group objects, repeater and flexible rows, bounds and identities still undergo structural validation. Concrete leaf values still undergo descriptor, sanitizer, and authority checks. Existing password and clone omission handling and normal field and Block authoring validation retain their contracts.
