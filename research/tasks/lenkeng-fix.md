Finish records that a fact-checker held back. Keep each record's existing "research_group" and origin.

These drafts are in data/devices/ (some are new, some are edited versions of accepted records): lenkeng-lkv383typec-m5-0, lenkeng-lkv844, lenkeng-lkv993, lenkeng-lkv993kvm-v3-0.
Re-check every claim in these files against the cited sources (open each one), fix what's wrong, set unknown values to null rather than guessing, and keep "input_interfaces" and per-mode "input" correct. Don't touch any other file.

Fact-checker findings ("same issue in" means the same problem appears in those records too):
- lenkeng-lkv383typec-m5-0 · conversion · unsupported · record says source switching by app → source lists 256 inputs/outputs and one-to-one/one-to-many/many-to-one/many-to-many + cascading with no app mention (https://www.lenkeng.com/p_detail/315/type/types)
- lenkeng-lkv844 · dimensions · wrong · record says RX 105.5 x 102.5 x 20 mm → source says RX 105.5(L)×02.5(W)×20(H) mm, obvious vendor typo with no 102.5 on page (https://www.lenkeng.com/p_detail/192/type/types)
- lenkeng-lkv844 · hdmi_input/conversion · omission · record omits HDR → source says HDR10 √ (https://www.lenkeng.com/p_detail/192/type/types)
- lenkeng-lkv993 · hdmi_input/conversion · omission · record omits HDR → source says support 4K@60Hz, HDR10 and HDR: HDR10 (https://www.lenkeng.com/p_detail/246/type/types)
- lenkeng-lkv993kvm-v3-0 · hdmi_input · overstated · record says ceiling 4K60 → source says 3840x2160@24/25/30/50/60Hz but 4096x2160@24/25/30/50Hz, no 4096@60Hz (https://www.lenkeng.com/p_detail/320/type/types)
