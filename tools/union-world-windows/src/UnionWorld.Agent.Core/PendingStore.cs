using Microsoft.Data.Sqlite;

namespace UnionWorld.Agent.Core;

public sealed record PendingEvent(long Id, string Type, DateTimeOffset At, string? Note);

/// <summary>Fila local (SQLite) de eventos do dispositivo. Sobrevive a reinício e queda de conexão; limitada em tamanho.</summary>
public interface IPendingStore : IDisposable
{
    void Enqueue(string type, DateTimeOffset at, string? note = null);
    IReadOnlyList<PendingEvent> Peek(int max);
    void Acknowledge(IEnumerable<long> ids);
    int Count();
    string? GetState(string key);
    void SetState(string key, string value);
}

public sealed class SqlitePendingStore : IPendingStore
{
    const int MaxQueued = 500;
    readonly SqliteConnection connection;

    public SqlitePendingStore(string path)
    {
        connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = SqliteOpenMode.ReadWriteCreate, Pooling = false }.ToString());
        connection.Open();
        Execute("PRAGMA journal_mode=WAL;");
        Execute("CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, at TEXT NOT NULL, note TEXT);");
        Execute("CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    }

    void Execute(string sql, params (string, object?)[] args)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in args) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        command.ExecuteNonQuery();
    }

    public void Enqueue(string type, DateTimeOffset at, string? note = null)
    {
        Execute("INSERT INTO events(type, at, note) VALUES($t, $a, $n);", ("$t", type), ("$a", at.ToString("O")), ("$n", note));
        Execute("DELETE FROM events WHERE id <= (SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET $max);", ("$max", MaxQueued));
    }

    public IReadOnlyList<PendingEvent> Peek(int max)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, type, at, note FROM events ORDER BY id LIMIT $m;";
        command.Parameters.AddWithValue("$m", max);
        using var reader = command.ExecuteReader();
        var list = new List<PendingEvent>();
        while (reader.Read())
            list.Add(new PendingEvent(reader.GetInt64(0), reader.GetString(1), DateTimeOffset.Parse(reader.GetString(2)), reader.IsDBNull(3) ? null : reader.GetString(3)));
        return list;
    }

    public void Acknowledge(IEnumerable<long> ids)
    {
        foreach (var id in ids) Execute("DELETE FROM events WHERE id = $i;", ("$i", id));
    }

    public int Count()
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT COUNT(*) FROM events;";
        return Convert.ToInt32(command.ExecuteScalar());
    }

    public string? GetState(string key)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT value FROM state WHERE key = $k;";
        command.Parameters.AddWithValue("$k", key);
        return command.ExecuteScalar() as string;
    }

    public void SetState(string key, string value) =>
        Execute("INSERT INTO state(key, value) VALUES($k, $v) ON CONFLICT(key) DO UPDATE SET value = excluded.value;", ("$k", key), ("$v", value));

    public void Dispose() => connection.Dispose();
}
