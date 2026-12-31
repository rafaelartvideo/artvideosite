using Microsoft.Data.Sqlite;
using UnionWorld.Agent.Core.Health;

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

public sealed class SqlitePendingStore : IPendingStore, IConnectivityStore
{
    const int MaxQueued = 500;
    readonly SqliteConnection connection;
    // Os serviços informam saúde de threads diferentes da que sincroniza.
    readonly object sync = new();

    public SqlitePendingStore(string path)
    {
        connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = SqliteOpenMode.ReadWriteCreate, Pooling = false }.ToString());
        connection.Open();
        Execute("PRAGMA journal_mode=WAL;");
        Execute("CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, at TEXT NOT NULL, note TEXT);");
        Execute("CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, value TEXT NOT NULL);");
        Execute("CREATE TABLE IF NOT EXISTS connectivity(id INTEGER PRIMARY KEY AUTOINCREMENT, service TEXT NOT NULL, type TEXT NOT NULL, at TEXT NOT NULL, reason TEXT, seconds INTEGER);");
    }

    public void AddConnectivity(string service, string type, DateTimeOffset at, string? reason, int? seconds)
    {
        lock (sync)
        {
            Execute("INSERT INTO connectivity(service, type, at, reason, seconds) VALUES($s, $t, $a, $r, $n);", ("$s", service), ("$t", type), ("$a", at.ToString("O")), ("$r", reason), ("$n", seconds));
            Execute("DELETE FROM connectivity WHERE id <= (SELECT id FROM connectivity ORDER BY id DESC LIMIT 1 OFFSET $max);", ("$max", MaxQueued));
        }
    }

    public IReadOnlyList<ConnectivityEvent> PeekConnectivity(int max)
    {
        lock (sync)
        {
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT id, service, type, at, reason, seconds FROM connectivity ORDER BY id LIMIT $m;";
            command.Parameters.AddWithValue("$m", max);
            using var reader = command.ExecuteReader();
            var list = new List<ConnectivityEvent>();
            while (reader.Read())
                list.Add(new ConnectivityEvent(reader.GetInt64(0), reader.GetString(1), reader.GetString(2), DateTimeOffset.Parse(reader.GetString(3)),
                    reader.IsDBNull(4) ? null : reader.GetString(4), reader.IsDBNull(5) ? null : reader.GetInt32(5)));
            return list;
        }
    }

    public void AcknowledgeConnectivity(IEnumerable<long> ids)
    {
        lock (sync) foreach (var id in ids) Execute("DELETE FROM connectivity WHERE id = $i;", ("$i", id));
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
        lock (sync)
        {
            Execute("INSERT INTO events(type, at, note) VALUES($t, $a, $n);", ("$t", type), ("$a", at.ToString("O")), ("$n", note));
            Execute("DELETE FROM events WHERE id <= (SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET $max);", ("$max", MaxQueued));
        }
    }

    public IReadOnlyList<PendingEvent> Peek(int max)
    {
        lock (sync)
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
    }

    public void Acknowledge(IEnumerable<long> ids)
    {
        lock (sync)
        {
            foreach (var id in ids) Execute("DELETE FROM events WHERE id = $i;", ("$i", id));
        }
    }

    public int Count()
    {
        lock (sync)
        {
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT COUNT(*) FROM events;";
            return Convert.ToInt32(command.ExecuteScalar());
        }
    }

    public string? GetState(string key)
    {
        lock (sync)
        {
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT value FROM state WHERE key = $k;";
            command.Parameters.AddWithValue("$k", key);
            return command.ExecuteScalar() as string;
        }
    }

    public void SetState(string key, string value)
    {
        lock (sync) Execute("INSERT INTO state(key, value) VALUES($k, $v) ON CONFLICT(key) DO UPDATE SET value = excluded.value;", ("$k", key), ("$v", value));
    }

    public void Dispose() => connection.Dispose();
}
