'use client';

import { useState, useMemo, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatNPR } from '@/lib/format';
import { createDonationAction, addDonationEntryAction } from './actions';
import { HeartHandshake, Plus, Search, UserCheck, UserPlus, X } from 'lucide-react';

export interface DonationMemberOption {
  id: string;
  memberNo: string;
  fullName: string;
  phone: string;
}

export interface DonationEntryItem {
  id: string;
  memberId: string | null;
  donorName: string;
  contactNumber: string | null;
  amount: string;
  remarks: string | null;
  recordedByName: string;
  createdAt: string;
}

export interface DonationCampaignItem {
  id: string;
  title: string;
  description: string | null;
  createdByName: string;
  createdAt: string;
  totalAmount: string;
  entries: DonationEntryItem[];
}

export function DonationBoard({
  donations,
  members,
}: {
  donations: DonationCampaignItem[];
  members: DonationMemberOption[];
}) {
  const router = useRouter();

  // Create donation state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  // Selected donation state
  const [selectedId, setSelectedId] = useState<string>(donations[0]?.id ?? '');
  const selectedDonation = useMemo(
    () => donations.find((d) => d.id === selectedId) ?? donations[0] ?? null,
    [donations, selectedId]
  );

  // Add entry state
  const [memberSearch, setMemberSearch] = useState('');
  const [memberDropdownOpen, setMemberDropdownOpen] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [donorName, setDonorName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [amount, setAmount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submittingEntry, setSubmittingEntry] = useState(false);
  const [entryError, setEntryError] = useState('');
  const [entrySuccess, setEntrySuccess] = useState('');

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMemberDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members.slice(0, 30);
    return members
      .filter(
        (m) =>
          m.fullName.toLowerCase().includes(q) ||
          m.memberNo.toLowerCase().includes(q) ||
          m.phone.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [memberSearch, members]);

  async function handleCreateDonation(e: React.FormEvent) {
    e.preventDefault();
    setCreateError('');
    setCreating(true);
    const res = await createDonationAction({ title, description });
    setCreating(false);
    if (res.error) {
      setCreateError(res.error);
      return;
    }
    setTitle('');
    setDescription('');
    if (res.donationId) {
      setSelectedId(res.donationId);
    }
    router.refresh();
  }

  function handleSelectMember(m: DonationMemberOption) {
    setSelectedMemberId(m.id);
    setDonorName(m.fullName);
    setContactNumber(m.phone);
    setMemberSearch(`${m.memberNo} — ${m.fullName}`);
    setMemberDropdownOpen(false);
  }

  function handleClearMember() {
    setSelectedMemberId(null);
    setMemberSearch('');
    setDonorName('');
    setContactNumber('');
  }

  async function handleAddEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDonation) return;
    setEntryError('');
    setEntrySuccess('');
    setSubmittingEntry(true);

    const res = await addDonationEntryAction({
      donationId: selectedDonation.id,
      memberId: selectedMemberId,
      donorName,
      contactNumber,
      amount: Number(amount),
      remarks,
    });

    setSubmittingEntry(false);

    if (res.error) {
      setEntryError(res.error);
      return;
    }

    setSelectedMemberId(null);
    setMemberSearch('');
    setDonorName('');
    setContactNumber('');
    setAmount('');
    setRemarks('');
    setEntrySuccess('Donation entry recorded.');
    router.refresh();
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Left Column: Create Donation + Campaign List */}
      <div className="space-y-6 lg:col-span-1">
        <Card>
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Plus className="h-4 w-4 text-primary" />
              Create New Donation
            </CardTitle>
          </CardHeader>
          <form onSubmit={handleCreateDonation}>
            <CardContent className="p-4 space-y-3 text-sm">
              {createError && (
                <div className="p-2 rounded bg-destructive/10 text-destructive text-xs">
                  {createError}
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-semibold">Donation Title *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Temple Renovation Fund, Relief Aid"
                  className="h-9 w-full rounded border bg-background px-3 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold">Description (Optional)</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Purpose or short note"
                  className="h-9 w-full rounded border bg-background px-3 text-sm"
                />
              </div>
              <Button type="submit" disabled={creating} className="w-full">
                {creating ? 'Creating...' : 'Create Donation'}
              </Button>
            </CardContent>
          </form>
        </Card>

        <Card>
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-sm font-semibold">
              Donations ({donations.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 space-y-1.5 max-h-[460px] overflow-y-auto">
            {donations.length === 0 ? (
              <p className="p-4 text-center text-xs text-muted-foreground">
                No donations created yet. Create one above to start recording entries.
              </p>
            ) : (
              donations.map((d) => {
                const isSelected = selectedDonation?.id === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(d.id);
                      setEntryError('');
                      setEntrySuccess('');
                    }}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      isSelected
                        ? 'bg-primary/10 border-primary'
                        : 'hover:bg-muted/50 border-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-sm leading-snug">{d.title}</span>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {d.entries.length} {d.entries.length === 1 ? 'entry' : 'entries'}
                      </Badge>
                    </div>
                    {d.description && (
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                        {d.description}
                      </p>
                    )}
                    <div className="flex items-center justify-between mt-2 text-xs">
                      <span className="text-muted-foreground">By {d.createdByName}</span>
                      <span className="font-mono font-bold text-emerald-600">
                        {formatNPR(d.totalAmount)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Right Column: Selected Donation Details + Add Entry + Entries Table */}
      <div className="space-y-6 lg:col-span-2">
        {!selectedDonation ? (
          <Card>
            <CardContent className="p-12 text-center text-muted-foreground space-y-2">
              <HeartHandshake className="h-10 w-10 mx-auto opacity-40" />
              <p className="text-sm font-medium">Select or create a donation to add entries.</p>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Summary Header */}
            <Card>
              <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold">{selectedDonation.title}</h2>
                    <Badge variant="secondary" className="text-[10px]">
                      Independent Record
                    </Badge>
                  </div>
                  {selectedDonation.description && (
                    <p className="text-xs text-muted-foreground mt-1">
                      {selectedDonation.description}
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Created by {selectedDonation.createdByName} on {selectedDonation.createdAt}
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <div className="text-xs text-muted-foreground">Total Contributed</div>
                  <div className="text-2xl font-bold font-mono text-emerald-600">
                    {formatNPR(selectedDonation.totalAmount)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {selectedDonation.entries.length} contributor{selectedDonation.entries.length === 1 ? '' : 's'}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Add Entry Form */}
            <Card>
              <CardHeader className="p-4 border-b">
                <CardTitle className="text-sm font-semibold">
                  Add Donation Entry — {selectedDonation.title}
                </CardTitle>
              </CardHeader>
              <form onSubmit={handleAddEntry}>
                <CardContent className="p-4 space-y-4 text-sm">
                  {entryError && (
                    <div className="p-2.5 rounded bg-destructive/10 text-destructive text-xs">
                      {entryError}
                    </div>
                  )}
                  {entrySuccess && (
                    <div className="p-2.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs">
                      {entrySuccess}
                    </div>
                  )}

                  {/* Member Picker (Optional) */}
                  <div className="space-y-1" ref={dropdownRef}>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold">
                        Select from Member List (Optional — leave blank for manual / non-member)
                      </label>
                      {selectedMemberId && (
                        <button
                          type="button"
                          onClick={handleClearMember}
                          className="text-xs text-primary hover:underline flex items-center gap-1"
                        >
                          <X className="h-3 w-3" /> Switch to Manual Entry
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={memberSearch}
                        onFocus={() => setMemberDropdownOpen(true)}
                        onChange={(e) => {
                          setMemberSearch(e.target.value);
                          setMemberDropdownOpen(true);
                          if (selectedMemberId) {
                            setSelectedMemberId(null);
                          }
                        }}
                        placeholder="Search member by name, member no, or phone..."
                        className="h-9 w-full rounded border bg-background pl-9 pr-3 text-sm"
                      />
                      {memberDropdownOpen && (
                        <div className="absolute z-40 mt-1 w-full max-h-52 overflow-y-auto rounded-md border bg-popover shadow-lg divide-y">
                          {filteredMembers.length === 0 ? (
                            <div className="p-3 text-xs text-muted-foreground text-center">
                              No matching group member. Enter name & contact manually below.
                            </div>
                          ) : (
                            filteredMembers.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => handleSelectMember(m)}
                                className="w-full text-left px-3 py-2 text-xs hover:bg-muted flex items-center justify-between"
                              >
                                <div>
                                  <span className="font-semibold">{m.fullName}</span>
                                  <span className="ml-2 text-muted-foreground font-mono">
                                    {m.memberNo}
                                  </span>
                                </div>
                                <span className="text-muted-foreground font-mono">{m.phone}</span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold flex items-center gap-1.5">
                        Donor Name *
                        {selectedMemberId ? (
                          <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-300">
                            <UserCheck className="h-2.5 w-2.5 mr-1" /> Group Member
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px]">
                            <UserPlus className="h-2.5 w-2.5 mr-1" /> Manual / External
                          </Badge>
                        )}
                      </label>
                      <input
                        type="text"
                        required
                        value={donorName}
                        onChange={(e) => setDonorName(e.target.value)}
                        placeholder="Full name of donor"
                        className="h-9 w-full rounded border bg-background px-3 text-sm"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold">Contact Number</label>
                      <input
                        type="text"
                        value={contactNumber}
                        onChange={(e) => setContactNumber(e.target.value)}
                        placeholder="e.g. 98XXXXXXXX"
                        className="h-9 w-full rounded border bg-background px-3 text-sm font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold">Amount Contributed (NPR) *</label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="0.01"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder="e.g. 1000"
                        className="h-9 w-full rounded border bg-background px-3 text-sm font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold">Remarks</label>
                      <input
                        type="text"
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="Optional note or remarks"
                        className="h-9 w-full rounded border bg-background px-3 text-sm"
                      />
                    </div>
                  </div>

                  <Button type="submit" disabled={submittingEntry} className="w-full sm:w-auto">
                    {submittingEntry ? 'Saving Entry...' : 'Add Donation Entry'}
                  </Button>
                </CardContent>
              </form>
            </Card>

            {/* Entries List */}
            <Card>
              <CardHeader className="p-4 border-b">
                <CardTitle className="text-sm font-semibold">
                  Contributors ({selectedDonation.entries.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-muted/40 border-b uppercase text-muted-foreground">
                    <tr>
                      <th className="p-3">Donor Name</th>
                      <th className="p-3">Contact</th>
                      <th className="p-3 text-right">Amount</th>
                      <th className="p-3">Remarks</th>
                      <th className="p-3">Recorded By</th>
                      <th className="p-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {selectedDonation.entries.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-muted-foreground">
                          No entries recorded for this donation yet.
                        </td>
                      </tr>
                    ) : (
                      selectedDonation.entries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-muted/20">
                          <td className="p-3">
                            <span className="font-medium text-foreground">{entry.donorName}</span>
                            <span className="ml-1.5">
                              {entry.memberId ? (
                                <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-300">
                                  Member
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="text-[10px]">
                                  External
                                </Badge>
                              )}
                            </span>
                          </td>
                          <td className="p-3 font-mono text-muted-foreground">
                            {entry.contactNumber || '—'}
                          </td>
                          <td className="p-3 text-right font-mono font-semibold text-emerald-600">
                            {formatNPR(entry.amount)}
                          </td>
                          <td className="p-3 text-muted-foreground">
                            {entry.remarks || '—'}
                          </td>
                          <td className="p-3 text-muted-foreground">
                            {entry.recordedByName}
                          </td>
                          <td className="p-3 font-mono text-muted-foreground whitespace-nowrap">
                            {entry.createdAt}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
