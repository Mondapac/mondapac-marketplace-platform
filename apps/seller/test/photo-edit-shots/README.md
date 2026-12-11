# Adjust photo dialog screenshots (not part of CI)

A throwaway page that opens the seller's "Adjust photo" dialog (photo studio 4a) on a drawn sample
photo and takes screenshots at 1280 and 375 px, light and dark, untouched and turned and trimmed.
Run from `apps/seller`:

    VITE_PATH=<vite package> PLAYWRIGHT_PATH=<playwright package> node test/photo-edit-shots/run.mjs <out-dir>
