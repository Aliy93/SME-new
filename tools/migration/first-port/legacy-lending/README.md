# Legacy lending shim (reference only)

The first port of SME-L into SME-new kept SME's services and endpoints as they
were, behind a dispatcher. The lending module has since been rebuilt in
AppCore's architecture (`backend/src/modules/lending/<feature>/{domain,
application,infrastructure,presentation}`); these files are kept here, outside
the build, only as the reference the rebuild was checked against. Nothing
imports them. Delete this folder once the rebuild is signed off.
