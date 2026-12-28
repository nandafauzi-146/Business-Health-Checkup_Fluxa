'use client'

import { useEffect, useState } from 'react'
import { Plus, Search, Edit, Trash2, X, Check, Folder } from 'lucide-react'
import { PageHeader } from '@/components/layout/Topbar'
import { SectionCard } from '@/components/ui/Cards'
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog'
import { createClient } from '@/lib/supabase/client'
import { getUserFacingError } from '@/lib/user-facing-error'

interface DebtCategory {
  id: string
  name: string
  created_at: string
}

export default function DebtCategoriesClient() {
  const supabase = createClient()
  const [categories, setCategories] = useState<DebtCategory[]>([])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingCategory, setEditingCategory] = useState<DebtCategory | null>(null)
  const [nameInput, setNameInput] = useState('')
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; category: DebtCategory | null }>({
    isOpen: false,
    category: null
  })
  const [notification, setNotification] = useState<{ type: 'ok' | 'bad'; text: string } | null>(null)

  const showNotification = (text: string, type: 'ok' | 'bad' = 'ok') => {
    setNotification({ type, text })
    setTimeout(() => setNotification(null), 3500)
  }

  useEffect(() => {
    let active = true
    const loadCategories = async () => {
      try {
        const { data, error } = await supabase
          .from('debt_categories')
          .select('id, name, created_at')
          .order('name', { ascending: true })
        if (error) throw error
        if (active) setCategories(data ?? [])
      } catch (err) {
        if (active) {
          showNotification(getUserFacingError(err, 'Kategori hutang & piutang belum dapat dimuat.'), 'bad')
        }
      } finally {
        if (active) setLoaded(true)
      }
    }
    void loadCategories()
    return () => { active = false }
  }, [supabase])

  const filtered = categories.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase())
  )

  const handleOpenAdd = () => {
    setEditingCategory(null)
    setNameInput('')
    setModalOpen(true)
  }

  const handleOpenEdit = (c: DebtCategory) => {
    setEditingCategory(c)
    setNameInput(c.name)
    setModalOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = nameInput.trim()
    if (!name || saving) return

    if (categories.some(c => c.name.toLowerCase() === name.toLowerCase() && c.id !== editingCategory?.id)) {
      showNotification('Kategori dengan nama tersebut sudah ada.', 'bad')
      return
    }

    setSaving(true)
    try {
      if (editingCategory) {
        const { error } = await supabase
          .from('debt_categories')
          .update({ name })
          .eq('id', editingCategory.id)
        if (error) throw error
        setCategories(prev =>
          prev.map(c => c.id === editingCategory.id ? { ...c, name } : c)
            .sort((a, b) => a.name.localeCompare(b.name))
        )
        showNotification(`Kategori "${name}" berhasil diperbarui.`, 'ok')
      } else {
        const { data: { user } } = await supabase.auth.getUser()
        const { data: inserted, error } = await supabase
          .from('debt_categories')
          .insert({ name, created_by: user?.id })
          .select('id, name, created_at')
          .single()
        if (error) throw error
        setCategories(prev => [...prev, inserted].sort((a, b) => a.name.localeCompare(b.name)))
        showNotification(`Kategori "${name}" berhasil ditambahkan.`, 'ok')
      }
      setModalOpen(false)
    } catch (err) {
      showNotification(getUserFacingError(err, 'Kategori gagal disimpan.'), 'bad')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = (cat: DebtCategory) => {
    setDeleteConfirm({ isOpen: true, category: cat })
  }

  const confirmDelete = async () => {
    const cat = deleteConfirm.category
    if (!cat || saving) return
    setSaving(true)
    try {
      const { error } = await supabase
        .from('debt_categories')
        .delete()
        .eq('id', cat.id)
      if (error) throw error
      setCategories(prev => prev.filter(c => c.id !== cat.id))
      showNotification(`Kategori "${cat.name}" berhasil dihapus.`, 'ok')
    } catch (err) {
      showNotification(getUserFacingError(err, 'Kategori gagal dihapus.'), 'bad')
    } finally {
      setSaving(false)
      setDeleteConfirm({ isOpen: false, category: null })
    }
  }

  return (
    <div>
      <PageHeader
        title="Kelola Kategori Hutang & Piutang"
        subtitle="Atur kategori peruntukan untuk transaksi hutang toko dan piutang usaha pada menu Hutang & Piutang"
        actions={
          <button onClick={handleOpenAdd} className="btn btn-primary" id="tambah-kategori-hutang-btn">
            <Plus size={15} /> Tambah Kategori
          </button>
        }
      />

      {notification && (
        <div style={{
          padding: '12px 16px',
          borderRadius: 12,
          marginBottom: 16,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: notification.type === 'ok' ? 'var(--oks)' : 'var(--bads)',
          color: notification.type === 'ok' ? 'var(--ok)' : 'var(--bad)',
          fontWeight: 600,
          fontSize: 13,
          border: `1px solid ${notification.type === 'ok' ? 'var(--ok)' : 'var(--bad)'}`
        }}>
          <span>{notification.text}</span>
          <button onClick={() => setNotification(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>✕</button>
        </div>
      )}

      <SectionCard title={`Daftar Kategori (${categories.length})`}>
        <div className="toolbar-row">
          <div className="search-bar" style={{ flex: 1, maxWidth: 380 }}>
            <Search size={15} color="var(--mute)" />
            <input
              type="text"
              placeholder="Cari kategori hutang / piutang..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--mute)' }}
              >
                ✕
              </button>
            )}
          </div>
        </div>

        <div className="table-container">
          <table className="data-table" style={{ minWidth: 480 }}>
            <thead>
              <tr>
                <th>Nama Kategori</th>
                <th>Dibuat</th>
                <th style={{ textAlign: 'right' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {!loaded ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: '36px 0', color: 'var(--mute)' }}>
                    Memuat kategori...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: '36px 0', color: 'var(--mute)' }}>
                    {categories.length === 0
                      ? 'Belum ada kategori tersimpan. Tambahkan kategori pertama Anda.'
                      : 'Tidak ada kategori yang cocok dengan pencarian'}
                  </td>
                </tr>
              ) : (
                filtered.map(c => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{
                          width: 32,
                          height: 32,
                          borderRadius: 8,
                          background: 'var(--accs)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}>
                          <Folder size={15} color="var(--acc)" />
                        </div>
                        <span style={{ fontWeight: 600, fontSize: 13.5 }}>{c.name}</span>
                      </div>
                    </td>
                    <td style={{ color: 'var(--mute)', fontSize: 13 }}>
                      {c.created_at
                        ? new Date(c.created_at).toLocaleDateString('id-ID', {
                            day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta'
                          })
                        : '-'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => handleOpenEdit(c)}
                          className="btn btn-secondary btn-sm"
                          title="Edit Kategori"
                        >
                          <Edit size={12} /> Edit
                        </button>
                        <button
                          onClick={() => handleDelete(c)}
                          className="btn btn-sm"
                          style={{ background: 'var(--bads)', color: 'var(--bad)', border: 'none' }}
                          title="Hapus Kategori"
                        >
                          <Trash2 size={12} /> Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {modalOpen && (
        <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && setModalOpen(false)}>
          <div className="modal-content" style={{ maxWidth: 460 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div>
                <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>
                  {editingCategory ? 'Edit Kategori' : 'Tambah Kategori Baru'}
                </h3>
                <p style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>
                  {editingCategory ? 'Perbarui nama kategori di database usaha' : 'Buat kategori baru untuk transaksi hutang & piutang'}
                </p>
              </div>
              <button className="icon-btn" onClick={() => setModalOpen(false)} aria-label="Tutup dialog">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <label className="label" htmlFor="debt-cat-name">
                    Nama Kategori *
                  </label>
                  <input
                    id="debt-cat-name"
                    type="text"
                    required
                    className="input"
                    placeholder="Contoh: Supplier / Bahan Baku, Konsinyasi Mitra..."
                    value={nameInput}
                    onChange={e => setNameInput(e.target.value)}
                  />
                </div>
              </div>

              <div className="modal-footer-sticky">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="btn btn-secondary"
                  disabled={saving}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={saving || !nameInput.trim()}
                >
                  <Check size={14} /> {saving ? 'Menyimpan...' : 'Simpan Kategori'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmationDialog
        isOpen={deleteConfirm.isOpen}
        onClose={() => setDeleteConfirm({ isOpen: false, category: null })}
        onConfirm={confirmDelete}
        title="Konfirmasi Hapus Kategori"
        message={`Apakah Anda yakin ingin menghapus kategori "${deleteConfirm.category?.name}"? Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel="Hapus"
        cancelLabel="Batal"
        variant="danger"
        icon="delete"
      />
    </div>
  )
}
